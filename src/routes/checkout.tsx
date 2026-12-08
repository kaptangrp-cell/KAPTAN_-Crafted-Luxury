import { readCheckoutDraft, saveCheckoutDraft, clearCheckoutDraft } from "@/lib/checkout-draft";
import { CatalogText } from "@/components/common/CatalogText";
import { PrivacyNotice } from "@/components/common/PrivacyNotice";
import { SHIPPING_GROSS } from "@/lib/tax";
import { BillingFields } from "@/components/checkout/BillingFields";
import { BillingInputSchema, emptyBilling, type BillingInput } from "@/lib/billing";
import { useCartHydrated } from "@/hooks/useCartHydrated";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { ShieldCheck, Lock, Truck, Minus, Plus, X, Pencil } from "lucide-react";
import { useCartStore } from "@/stores/cartStore";
import { useAuthStore } from "@/stores/authStore";
import { PageLayout } from "@/components/layout/PageLayout";
import { createOrder, getCheckoutQuote } from "@/lib/orders.functions";
import {
  createStripeCheckoutSession,
  createPaypalCheckoutOrder,
  createStripePaymentIntentForOrder,
  confirmStripeOrderPayment,
  getPaymentAvailability,
  cancelCheckout,
} from "@/lib/payments.functions";
import { getMyAddresses, saveAddress, rememberPaymentMethod } from "@/lib/profile.functions";
import { getStripeJs } from "@/lib/payments/stripe-client";
import {
  prepareAttempt,
  recordAttemptOrder,
  finishAttempt,
  forgetAttempt,
} from "@/lib/checkout-attempt";
import { z } from "zod";
import type { StripePaymentRequestButtonElement } from "@stripe/stripe-js";
import { COUNTRIES } from "@/lib/countries";

const STRIPE_ENABLED = Boolean(import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY);
const PAYPAL_ENABLED = Boolean(import.meta.env.VITE_PAYPAL_CLIENT_ID);

type ExpressCheckoutItem = { productId: string; variantId: string | null; quantity: number };

/**
 * Apple Pay / Google Pay "express checkout" button, rendered via Stripe's
 * PaymentRequest API. Only appears when the browser/device actually
 * supports a wallet (Stripe's canMakePayment() check) — there's no
 * fallback fake button. The wallet sheet collects name/email/phone/
 * shipping address itself, so a real order is created from that data,
 * a PaymentIntent is confirmed client-side, and the server verifies the
 * PaymentIntent before marking the order paid.
 */
function ExpressCheckout({
  billing,
  enabled,
  amount,
  shippingAmount,
  phoneRequired,
  items,
  onOrderPlaced,
}: {
  billing: BillingInput;
  enabled: boolean;
  amount: number;
  shippingAmount: number;
  phoneRequired: boolean;
  items: ExpressCheckoutItem[];
  onOrderPlaced: (orderId: string) => void;
}) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(false);
  const createOrderFn = useServerFn(createOrder);
  const quoteFn = useServerFn(getCheckoutQuote);
  const createIntentFn = useServerFn(createStripePaymentIntentForOrder);
  const confirmPaymentFn = useServerFn(confirmStripeOrderPayment);
  const cancelFn = useServerFn(cancelCheckout);

  useEffect(() => {
    if (!enabled || !STRIPE_ENABLED || amount <= 0 || items.length === 0) return;

    let cancelled = false;
    let button: StripePaymentRequestButtonElement | undefined;

    (async () => {
      const stripe = await getStripeJs();
      if (!stripe || !containerRef.current || cancelled) return;

      const paymentRequest = stripe.paymentRequest({
        country: "DE",
        currency: "eur",
        total: { label: "KAPTAN", amount: Math.round(amount * 100) },
        requestPayerName: true,
        requestPayerEmail: true,
        requestPayerPhone: phoneRequired,
        requestShipping: true,
        shippingOptions: [
          {
            id: "standard",
            label:
              shippingAmount === 0
                ? t("checkout.freeShippingLabel")
                : t("checkout.standardShippingLabel"),
            detail: t("checkout.standardShippingDetail"),
            amount: Math.round(shippingAmount * 100),
          },
        ],
      });

      const canPay = await paymentRequest.canMakePayment();
      if (!canPay || cancelled) return;

      setAvailable(true);

      const elements = stripe.elements();
      const prButton = elements.create("paymentRequestButton", {
        paymentRequest,
        style: { paymentRequestButton: { theme: "dark", height: "48px" } },
      });
      button = prButton;
      prButton.mount(containerRef.current);

      paymentRequest.on("paymentmethod", async (ev) => {
        try {
          const quote = await quoteFn({ data: { items } });
          useCartStore.getState().refreshPrices(quote.lines);
          if (Math.round(quote.total * 100) !== Math.round(amount * 100)) {
            ev.complete("fail");
            toast.info(t("checkout.basketRefreshed"));
            return;
          }
          const shippingAddr = ev.shippingAddress;

          const payload = {
            expectedTotal: amount,
            billing,
            customer_name: ev.payerName ?? "",
            customer_email: ev.payerEmail ?? "",
            customer_phone: ev.payerPhone ?? "",
            shipping_address: {
              full_name: ev.payerName ?? "",
              phone: ev.payerPhone ?? "",
              line1: shippingAddr?.addressLine?.[0] ?? "",
              line2: shippingAddr?.addressLine?.[1] || null,
              city: shippingAddr?.city ?? "",
              state: shippingAddr?.region ?? null,
              postal_code: shippingAddr?.postalCode ?? "",
              country: shippingAddr?.country ?? "DE",
            },
            items,
            payment_method: "card" as const,
            notes: null,
          };
          const requestKey = await prepareAttempt(payload, (orderId) =>
            cancelFn({ data: { orderId } }),
          );
          const { orderId } = await createOrderFn({ data: { ...payload, requestKey } });
          recordAttemptOrder(orderId);

          const { clientSecret, paymentIntentId } = await createIntentFn({ data: { orderId } });

          const confirmResult = await stripe.confirmCardPayment(
            clientSecret,
            { payment_method: ev.paymentMethod.id },
            { handleActions: false },
          );

          if (confirmResult.error) {
            ev.complete("fail");
            toast.error(confirmResult.error.message ?? t("checkout.paymentFailedToast"));
            return;
          }

          ev.complete("success");

          if (confirmResult.paymentIntent?.status === "requires_action") {
            const actionResult = await stripe.confirmCardPayment(clientSecret);
            if (actionResult.error) {
              toast.error(actionResult.error.message ?? t("checkout.paymentCouldNotComplete"));
              return;
            }
          }

          await confirmPaymentFn({ data: { orderId, paymentIntentId } });
          onOrderPlaced(orderId);
        } catch (err) {
          ev.complete("fail");
          if (err instanceof Error && err.message.includes("Prices changed")) {
            const latest = await quoteFn({ data: { items } }).catch(() => null);
            if (latest) useCartStore.getState().refreshPrices(latest.lines);
            forgetAttempt();
            toast.info(t("checkout.basketRefreshed"));
          } else toast.error(err instanceof Error ? err.message : t("checkout.paymentFailedToast"));
        }
      });
    })().catch(() => {
      if (!cancelled) setAvailable(false);
    });

    return () => {
      cancelled = true;
      button?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    enabled,
    amount,
    shippingAmount,
    phoneRequired,
    JSON.stringify(items),
    JSON.stringify(billing),
  ]);

  if (!STRIPE_ENABLED || !enabled) return null;

  return (
    <div className={available ? "mb-6" : "hidden"}>
      <div ref={containerRef} />
      <div className="my-4 flex items-center gap-3 text-white/30">
        <span className="h-px flex-1 bg-gold/10" />
        <span className="text-[11px] uppercase tracking-wider">
          {t("checkout.expressCheckoutDivider")}
        </span>
        <span className="h-px flex-1 bg-gold/10" />
      </div>
    </div>
  );
}

export const Route = createFileRoute("/checkout")({
  validateSearch: (input) => z.object({ cancelOrderId: z.string().uuid().optional() }).parse(input),
  head: () => ({ meta: [{ title: "Checkout — KAPTAN" }, { name: "robots", content: "noindex" }] }),
  component: CheckoutPage,
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PAYMENT_METHODS = ["cod", "bank_transfer", "card", "paypal"] as const;

function CheckoutPage() {
  const cartHydrated = useCartHydrated();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { items, subtotal, removeItem, updateQuantity, refreshPrices } = useCartStore();
  const { user, profile, isLoading: authLoading } = useAuthStore();
  const availabilityFn = useServerFn(getPaymentAvailability);
  const cancelFn = useServerFn(cancelCheckout);
  const { cancelOrderId } = Route.useSearch();
  const cancellation = useQuery({
    queryKey: ["cancel-checkout", user?.id, cancelOrderId],
    queryFn: async () => {
      const result = await cancelFn({ data: { orderId: cancelOrderId! } });
      forgetAttempt(cancelOrderId!);
      return result;
    },
    enabled: Boolean(cancelOrderId),
    retry: false,
    staleTime: Infinity,
  });
  const { data: availability } = useQuery({
    queryKey: ["payment-availability"],
    queryFn: () => availabilityFn(),
    staleTime: 0,
  });
  const cardEnabled = STRIPE_ENABLED && Boolean(availability?.card);
  const paypalEnabled = PAYPAL_ENABLED && Boolean(availability?.paypal);
  const createOrderFn = useServerFn(createOrder);
  const quoteFn = useServerFn(getCheckoutQuote);
  const createStripeSessionFn = useServerFn(createStripeCheckoutSession);
  const createPaypalOrderFn = useServerFn(createPaypalCheckoutOrder);
  const getAddressesFn = useServerFn(getMyAddresses);
  const saveAddressFn = useServerFn(saveAddress);
  const rememberPaymentMethodFn = useServerFn(rememberPaymentMethod);
  const [submitting, setSubmitting] = useState(false);
  const submitLock = useRef(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [fulfillment, setFulfillment] = useState<"delivery" | "pickup">("delivery");
  const quoteItems = items.map(({ productId, variantId, quantity }) => ({
    productId,
    variantId,
    quantity,
  }));
  const priceQuote = useQuery({
    queryKey: ["checkout-quote", fulfillment, JSON.stringify(quoteItems)],
    queryFn: () => quoteFn({ data: { items: quoteItems, fulfillment } }),
    enabled: cartHydrated && items.length > 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  useEffect(() => {
    if (priceQuote.data) refreshPrices(priceQuote.data.lines);
  }, [priceQuote.data, refreshPrices]);

  const total = subtotal();
  const shipping = fulfillment === "pickup" || total > 50 ? 0 : SHIPPING_GROSS;
  const grandTotal = total + shipping;

  const { data: addressesData } = useQuery({
    queryKey: ["my-addresses", user?.id],
    queryFn: () => getAddressesFn(),
    enabled: Boolean(user),
  });
  const addresses = useMemo(() => addressesData?.addresses ?? [], [addressesData]);

  const [selectedAddressId, setSelectedAddressId] = useState<string>("new");
  const [saveThisAddress, setSaveThisAddress] = useState(false);
  const prefilledDefault = useRef(false);

  const savedPaymentMethod = profile?.last_payment_method;
  const initialPaymentMethod =
    savedPaymentMethod === "card" || savedPaymentMethod === "paypal" ? savedPaymentMethod : "card";

  const [billing, setBilling] = useState<BillingInput>({ ...emptyBilling });
  const [billingError, setBillingError] = useState("");
  const [draftOwner, setDraftOwner] = useState<string | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const owner = user?.id ?? "guest";
  const [form, setForm] = useState({
    customer_name: profile?.full_name ?? "",
    customer_email: user?.email ?? "",
    customer_phone: profile?.phone ?? "",
    line1: "",
    line2: "",
    city: "",
    state: "",
    postal_code: "",
    country: "DE",
    payment_method: initialPaymentMethod as (typeof PAYMENT_METHODS)[number],
    notes: "",
  });

  useEffect(() => {
    if (authLoading || draftOwner === owner) return;
    const draft = readCheckoutDraft(owner);
    if (draft) {
      setForm(draft.form);
      setBilling(draft.billing);
      setFulfillment(draft.fulfillment);
      prefilledDefault.current = true;
      setDraftRestored(true);
    } else {
      setForm({
        customer_name: profile?.full_name ?? "",
        customer_email: user?.email ?? "",
        customer_phone: profile?.phone ?? "",
        line1: "",
        line2: "",
        city: "",
        state: "",
        postal_code: "",
        country: "DE",
        payment_method: "card",
        notes: "",
      });
      setBilling({ ...emptyBilling });
      setFulfillment("delivery");
      prefilledDefault.current = false;
      setDraftRestored(false);
    }
    setSelectedAddressId("new");
    setSaveThisAddress(false);
    setDraftOwner(owner);
  }, [authLoading, owner, draftOwner, profile, user]);

  useEffect(() => {
    if (authLoading || draftOwner !== owner) return;
    saveCheckoutDraft({
      owner,
      fulfillment,
      savedAt: Date.now(),
      form: { ...form, country: "DE" },
      billing,
    });
  }, [authLoading, draftOwner, owner, form, billing, fulfillment]);

  useEffect(() => {
    if (!availability) return;
    setForm((current) => {
      if (
        (current.payment_method === "card" && cardEnabled) ||
        (current.payment_method === "paypal" && paypalEnabled)
      )
        return current;
      return { ...current, payment_method: cardEnabled ? "card" : "paypal" };
    });
  }, [availability, cardEnabled, paypalEnabled]);

  function set<K extends keyof typeof form>(k: K, v: (typeof form)[K]) {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => {
      if (!e[k as string]) return e;
      const next = { ...e };
      delete next[k as string];
      return next;
    });
  }

  // Prefill from the customer's default saved address the first time their
  // address book loads, but only if they haven't already typed anything.
  useEffect(() => {
    if (authLoading || draftOwner !== owner || prefilledDefault.current || addresses.length === 0)
      return;
    prefilledDefault.current = true;

    const def = addresses.find((a) => a.is_default) ?? addresses[0];
    if (!def) return;

    setSelectedAddressId(def.id);
    setForm((f) => ({
      ...f,
      customer_name: f.customer_name || def.full_name,
      customer_phone: f.customer_phone || def.phone || "",
      line1: def.line1,
      line2: def.line2 ?? "",
      city: def.city,
      state: def.state ?? "",
      postal_code: def.postal_code,
      country: def.country,
    }));
  }, [addresses, authLoading, draftOwner, owner]);

  function selectAddress(id: string) {
    setSelectedAddressId(id);

    if (id === "new") {
      setForm((f) => ({ ...f, line1: "", line2: "", city: "", state: "", postal_code: "" }));
      return;
    }

    const addr = addresses.find((a) => a.id === id);
    if (!addr) return;

    setForm((f) => ({
      ...f,
      customer_name: addr.full_name,
      customer_phone: addr.phone || f.customer_phone,
      line1: addr.line1,
      line2: addr.line2 ?? "",
      city: addr.city,
      state: addr.state ?? "",
      postal_code: addr.postal_code,
      country: addr.country,
    }));
    setErrors({});
  }

  function validate() {
    const next: Record<string, string> = {};

    if (!form.customer_name.trim()) next.customer_name = t("checkout.errorRequired");
    if (!form.customer_email.trim()) next.customer_email = t("checkout.errorRequired");
    else if (!EMAIL_RE.test(form.customer_email.trim()))
      next.customer_email = t("checkout.errorInvalidEmail");
    if (fulfillment === "delivery" && availability?.phoneRequired && !form.customer_phone.trim())
      next.customer_phone = t("checkout.errorRequired");
    else if (
      form.customer_phone.trim() &&
      (form.customer_phone.trim().length < 3 || form.customer_phone.trim().length > 40)
    )
      next.customer_phone = t("checkout.phoneInvalid");
    if (!form.line1.trim()) next.line1 = t("checkout.errorRequired");
    if (!form.city.trim()) next.city = t("checkout.errorRequired");
    if (!form.postal_code.trim()) next.postal_code = t("checkout.errorRequired");
    if (!form.country.trim()) next.country = t("checkout.errorRequired");

    const billingCheck = BillingInputSchema.safeParse(billing);
    setBillingError(billingCheck.success ? "" : t("billing.invalid"));
    if (!billingCheck.success) next.billing = t("billing.invalid");
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitLock.current || authLoading || draftOwner !== owner) return;

    if (!cartHydrated) return;

    if (items.length === 0) {
      toast.error(t("checkout.emptyCartError"));
      return;
    }

    if (
      (form.payment_method === "card" ? !cardEnabled : !paypalEnabled) ||
      (cancelOrderId && !cancellation.isSuccess)
    ) {
      toast.error(t("checkout.paymentUnavailable"));
      return;
    }

    if (!validate()) {
      toast.error(t("checkout.errorFixFields"));
      return;
    }

    submitLock.current = true;
    setSubmitting(true);

    try {
      const quote = await quoteFn({ data: { items: quoteItems, fulfillment } });
      refreshPrices(quote.lines);
      if (Math.round(quote.total * 100) !== Math.round(grandTotal * 100)) {
        toast.info(t("checkout.basketRefreshed"));
        return;
      }
      const payload = {
        fulfillment,
        billing,
        expectedTotal: grandTotal,
        customer_name: form.customer_name,
        customer_email: form.customer_email,
        customer_phone: form.customer_phone,
        shipping_address: {
          full_name: form.customer_name,
          phone: form.customer_phone,
          line1: form.line1,
          line2: form.line2 || null,
          city: form.city,
          state: form.state || null,
          postal_code: form.postal_code,
          country: form.country,
        },
        items: items.map((i) => ({
          productId: i.productId,
          variantId: i.variantId,
          quantity: i.quantity,
        })),
        payment_method: form.payment_method as "card" | "paypal",
        notes: form.notes || null,
      };
      const requestKey = await prepareAttempt(payload, (orderId) =>
        cancelFn({ data: { orderId } }),
      );
      const { orderId } = await createOrderFn({ data: { ...payload, requestKey } });
      recordAttemptOrder(orderId);

      // Fire-and-forget account conveniences — never block the order on these.
      if (user) {
        rememberPaymentMethodFn({ data: { payment_method: form.payment_method } }).catch(() => {});

        if (saveThisAddress && selectedAddressId === "new") {
          saveAddressFn({
            data: {
              full_name: form.customer_name,
              phone: form.customer_phone,
              line1: form.line1,
              line2: form.line2 || null,
              city: form.city,
              state: form.state || null,
              postal_code: form.postal_code,
              country: form.country,
              is_default: addresses.length === 0,
            },
          }).catch(() => {});
        }
      }

      if (form.payment_method === "card") {
        const { url } = await createStripeSessionFn({
          data: { orderId },
        });
        window.location.href = url;
        return;
      }

      if (form.payment_method === "paypal") {
        const { url } = await createPaypalOrderFn({
          data: { orderId },
        });
        window.location.href = url;
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.message === "Checkout expired. Start a new checkout.")
        forgetAttempt();
      if (err instanceof Error && err.message.includes("Prices changed")) {
        const latest = await quoteFn({ data: { items: quoteItems, fulfillment } }).catch(
          () => null,
        );
        if (latest) refreshPrices(latest.lines);
        forgetAttempt();
        toast.info(t("checkout.basketRefreshed"));
      } else toast.error(err instanceof Error ? err.message : t("checkout.orderFailedToast"));
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  }

  if (!cartHydrated)
    return (
      <PageLayout>
        <p role="status" className="px-4 py-20 text-center text-white/70">
          {t("cart.loadingSaved")}
        </p>
      </PageLayout>
    );

  if (items.length === 0) {
    return (
      <PageLayout>
        <section className="mx-auto max-w-2xl px-4 py-20 text-center">
          <h1 className="font-serif text-3xl text-white">{t("checkout.emptyTitle")}</h1>
          <Link
            to="/products"
            className="mt-6 inline-block border border-gold px-4 py-2 text-sm text-gold hover:bg-gold hover:text-black"
          >
            {t("cart.continueShopping")}
          </Link>
        </section>
      </PageLayout>
    );
  }

  return (
    <PageLayout>
      <section className="mx-auto max-w-6xl px-4 pt-6 sm:pt-10 pb-32 md:py-12 md:px-6 [&:has(input:focus)_.mobile-checkout-bar]:hidden [&:has(textarea:focus)_.mobile-checkout-bar]:hidden [&:has(select:focus)_.mobile-checkout-bar]:hidden">
        <h1 className="font-serif text-4xl font-semibold text-white">{t("checkout.title")}</h1>
        <p className="mt-3 text-white/70">
          {t(user ? "checkout.quickIntro" : "checkout.guestIntro")}
        </p>
        <p className="mt-2 text-sm text-gold">{t("checkout.quickSteps")}</p>

        {draftRestored && (
          <p className="mt-3 text-sm text-white/70" role="status">
            {t("checkout.detailsRestored")}{" "}
            <button
              type="button"
              className="text-gold underline"
              onClick={() => {
                clearCheckoutDraft();
                setForm({
                  customer_name: "",
                  customer_email: "",
                  customer_phone: "",
                  line1: "",
                  line2: "",
                  city: "",
                  state: "",
                  postal_code: "",
                  country: "DE",
                  payment_method: cardEnabled ? "card" : "paypal",
                  notes: "",
                });
                setBilling({ ...emptyBilling });
                setFulfillment("delivery");
                setDraftRestored(false);
              }}
            >
              {t("checkout.clearDetails")}
            </button>
          </p>
        )}
        {!cardEnabled && !paypalEnabled && (
          <p className="mt-4 text-amber-200" role="status">
            {t("checkout.paymentUnavailable")}
          </p>
        )}
        {cancelOrderId && (
          <p className="mt-4 text-white/80" role="status">
            {cancellation.error
              ? cancellation.error.message
              : t(
                  cancellation.isSuccess
                    ? "checkout.cancelledPayment"
                    : "checkout.cancellingPayment",
                )}
          </p>
        )}
        {priceQuote.error && (
          <p role="alert" className="mt-4 text-red-300">
            {priceQuote.error.message}{" "}
            <button type="button" className="underline" onClick={() => priceQuote.refetch()}>
              {t("common.retry", { defaultValue: "Retry" })}
            </button>
          </p>
        )}
        <fieldset className="mt-6 rounded-xl border border-gold/30 p-4">
          <legend className="px-2 font-serif text-lg text-gold">
            {t("checkout.fulfillmentTitle")}
          </legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {(["delivery", "pickup"] as const).map((method) => (
              <label
                key={method}
                className={`flex min-h-16 cursor-pointer items-center gap-3 rounded-lg border p-4 ${fulfillment === method ? "border-gold bg-gold/10" : "border-white/20"}`}
              >
                <input
                  type="radio"
                  name="fulfillment"
                  value={method}
                  checked={fulfillment === method}
                  disabled={submitting}
                  onChange={() => setFulfillment(method)}
                  className="h-5 w-5 accent-gold"
                />
                <span>{t(`checkout.${method}Option`)}</span>
              </label>
            ))}
          </div>
          {fulfillment === "pickup" && (
            <p className="mt-3 text-sm text-white/80">{t("checkout.pickupHelp")}</p>
          )}
        </fieldset>
        <div className="mt-6">
          <ExpressCheckout
            billing={billing}
            enabled={
              fulfillment === "delivery" &&
              priceQuote.isSuccess &&
              BillingInputSchema.safeParse(billing).success &&
              cardEnabled &&
              (!cancelOrderId || cancellation.isSuccess)
            }
            amount={grandTotal}
            shippingAmount={shipping}
            phoneRequired={Boolean(availability?.phoneRequired)}
            items={items.map((i) => ({
              productId: i.productId,
              variantId: i.variantId,
              quantity: i.quantity,
            }))}
            onOrderPlaced={(orderId) => {
              finishAttempt(orderId);
              toast.success(t("checkout.orderPlacedGenericToast"));
              navigate({ to: "/checkout/complete", search: { orderId } });
            }}
          />
        </div>

        <form
          id="quick-checkout-form"
          onSubmit={handleSubmit}
          className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_360px]"
        >
          <fieldset
            disabled={submitting || authLoading || draftOwner !== owner}
            className="min-w-0 space-y-6"
          >
            <section>
              <h2 className="font-serif text-lg text-gold">{t("checkout.contactSection")}</h2>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <Field
                  label={t("checkout.fullName")}
                  value={form.customer_name}
                  onChange={(v) => set("customer_name", v)}
                  autoComplete="name"
                  error={errors.customer_name}
                  required
                />
                <Field
                  label={t("checkout.email")}
                  type="email"
                  value={form.customer_email}
                  onChange={(v) => set("customer_email", v)}
                  autoComplete="email"
                  error={errors.customer_email}
                  required
                />
                <Field
                  label={t(
                    availability?.phoneRequired
                      ? "checkout.phoneRequired"
                      : "checkout.phoneOptional",
                  )}
                  type="tel"
                  value={form.customer_phone}
                  onChange={(v) => set("customer_phone", v)}
                  autoComplete="tel"
                  error={errors.customer_phone}
                  required={fulfillment === "delivery" && Boolean(availability?.phoneRequired)}
                />
              </div>
              <p className="mt-2 text-xs text-white/60">{t("checkout.phoneHelp")}</p>
            </section>

            <section>
              <h2 className="font-serif text-lg text-gold">
                {t(
                  fulfillment === "pickup"
                    ? "checkout.pickupBillingAddress"
                    : "checkout.shippingAddressSection",
                )}
              </h2>

              <p className="mt-2 text-xs text-white/60">
                {t(
                  fulfillment === "pickup" ? "checkout.pickupBillingHelp" : "checkout.addressHelp",
                )}
              </p>
              {user && addresses.length > 0 && (
                <label className="mt-3 block">
                  <span className="mb-1 block text-xs uppercase tracking-wider text-gold/70">
                    {t("checkout.shipToLabel")}
                  </span>
                  <select
                    value={selectedAddressId}
                    onChange={(e) => selectAddress(e.target.value)}
                    className="w-full border border-gold/20 bg-[#1A1A1A] px-3 py-2 text-sm text-white outline-none focus:border-gold"
                  >
                    {addresses.map((a) => (
                      <option key={a.id} value={a.id} className="bg-[#1A1A1A]">
                        {a.label || t("checkout.savedAddressFallbackLabel")}
                        {" — "}
                        {a.line1}, {a.city}
                      </option>
                    ))}
                    <option value="new" className="bg-[#1A1A1A]">
                      {t("checkout.newAddressOption")}
                    </option>
                  </select>
                </label>
              )}

              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <Field
                  className="md:col-span-2"
                  label={t("checkout.addressLine1")}
                  value={form.line1}
                  onChange={(v) => {
                    const match = addresses.find(
                      (a) => a.line1 + ", " + a.postal_code + " " + a.city === v,
                    );
                    if (match) selectAddress(match.id);
                    else set("line1", v);
                  }}
                  list={addresses.length ? "saved-street-addresses" : undefined}
                  autoComplete="shipping address-line1"
                  error={errors.line1}
                  required
                />

                <Field
                  label={t("checkout.city")}
                  value={form.city}
                  onChange={(v) => set("city", v)}
                  autoComplete="address-level2"
                  error={errors.city}
                  required
                />

                <Field
                  label={t("checkout.postalCode")}
                  value={form.postal_code}
                  onChange={(v) => set("postal_code", v)}
                  autoComplete="shipping postal-code"
                  inputMode="numeric"
                  error={errors.postal_code}
                  required
                />
                <label className="block">
                  <span className="mb-1 block text-xs uppercase tracking-wider text-gold/70">
                    {t("checkout.country")}
                  </span>
                  <select
                    value={form.country}
                    onChange={(e) => set("country", e.target.value)}
                    autoComplete="country"
                    className={`w-full border bg-[#1A1A1A] px-3 py-2 text-sm text-white outline-none focus:border-gold ${
                      errors.country ? "border-red-500" : "border-gold/20"
                    }`}
                  >
                    {COUNTRIES.filter((country) => country.code === "DE").map((c) => (
                      <option key={c.code} value={c.code} className="bg-[#1A1A1A]">
                        {new Intl.DisplayNames([i18n.language], { type: "region" }).of(c.code) ??
                          c.name}
                      </option>
                    ))}
                  </select>
                  {errors.country && <p className="mt-1 text-xs text-red-400">{errors.country}</p>}
                </label>
              </div>

              {addresses.length > 0 && (
                <datalist id="saved-street-addresses">
                  {addresses.map((a) => (
                    <option key={a.id} value={a.line1 + ", " + a.postal_code + " " + a.city} />
                  ))}
                </datalist>
              )}
              <details className="mt-3 text-sm text-white/70">
                <summary className="cursor-pointer text-gold">
                  {t("checkout.addressExtras")}
                </summary>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <Field
                    className="md:col-span-2"
                    label={t("checkout.addressLine2")}
                    value={form.line2}
                    onChange={(v) => set("line2", v)}
                    autoComplete="address-line2"
                  />
                  <Field
                    label={t("checkout.stateRegion")}
                    value={form.state}
                    onChange={(v) => set("state", v)}
                    autoComplete="address-level1"
                  />
                </div>
              </details>

              {user && selectedAddressId === "new" && (
                <label className="mt-3 flex items-center gap-2 text-sm text-white/70">
                  <input
                    type="checkbox"
                    checked={saveThisAddress}
                    onChange={(e) => setSaveThisAddress(e.target.checked)}
                    className="accent-gold"
                  />
                  {t("checkout.saveAddressLabel")}
                </label>
              )}
            </section>

            <BillingFields
              compact
              value={billing}
              onChange={(value) => {
                setBilling(value);
                setBillingError("");
              }}
              error={billingError}
            />

            <section>
              <h2 className="font-serif text-lg text-gold">{t("checkout.paymentMethodSection")}</h2>
              <div className="mt-3 space-y-2">
                {[
                  {
                    v: "card",
                    label: t("checkout.cardLabel"),
                    desc: cardEnabled
                      ? t("checkout.cardDescEnabled")
                      : t("checkout.cardDescComingSoon"),
                    disabled: !cardEnabled,
                  },
                  {
                    v: "paypal",
                    label: t("checkout.paypalLabel"),
                    desc: paypalEnabled
                      ? t("checkout.paypalDescEnabled")
                      : t("checkout.paypalDescComingSoon"),
                    disabled: !paypalEnabled,
                  },
                ].map((opt) => (
                  <label
                    key={opt.v}
                    className={`flex items-start gap-3 border p-3 ${
                      opt.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
                    } ${form.payment_method === opt.v ? "border-gold bg-gold/5" : "border-gold/20"}`}
                  >
                    <input
                      type="radio"
                      name="payment"
                      disabled={opt.disabled}
                      checked={!opt.disabled && form.payment_method === opt.v}
                      onChange={() =>
                        set("payment_method", opt.v as "cod" | "bank_transfer" | "card" | "paypal")
                      }
                      className="mt-1 accent-gold"
                    />
                    <div className="flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm text-white">{opt.label}</p>
                        {opt.v === "card" && (
                          <div className="flex gap-1">
                            {["VISA", "Mastercard", "AMEX"].map((brand) => (
                              <span
                                key={brand}
                                className="rounded border border-white/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-white/50"
                              >
                                {brand}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <p className="text-xs text-white/50">{opt.desc}</p>
                    </div>
                  </label>
                ))}
              </div>
            </section>

            <details>
              <summary className="cursor-pointer text-sm text-gold">
                {t("checkout.orderNotesSection")}
              </summary>
              <label htmlFor="order-notes" className="font-serif text-lg text-gold">
                {t("checkout.orderNotesSection")}
              </label>
              <textarea
                id="order-notes"
                value={form.notes}
                onChange={(e) => set("notes", e.target.value)}
                rows={3}
                className="mt-2 w-full border border-gold/20 bg-[#1A1A1A] p-3 text-sm text-white outline-none focus:border-gold"
              />
            </details>
          </fieldset>

          <aside className="h-fit border border-gold/20 bg-[#1A1A1A] p-6 lg:order-none lg:sticky lg:top-24 lg:self-start">
            <div className="flex items-center justify-between">
              <h2 className="font-serif text-lg text-white">{t("cart.orderSummary")}</h2>
              <Link
                to="/cart"
                className="flex items-center gap-1 text-xs text-gold/70 hover:text-gold"
              >
                <Pencil size={11} />
                {t("checkout.editCart")}
              </Link>
            </div>

            <ul className="mt-4 space-y-3 border-b border-gold/10 pb-4">
              {items.map((i) => (
                <li key={i.id} className="flex items-start justify-between gap-2 text-xs">
                  <img
                    src={i.imageUrl || "/product-placeholder.svg"}
                    onError={(event) => {
                      const image = event.currentTarget;
                      if (image.getAttribute("src") !== "/product-placeholder.svg")
                        image.src = "/product-placeholder.svg";
                    }}
                    alt=""
                    className="h-16 w-16 shrink-0 rounded object-contain bg-white/5"
                  />
                  <div className="flex-1">
                    <span className="text-white/80">
                      <CatalogText text={i.name} />
                      {i.variantLabel && (
                        <span className="block text-gold-dark">
                          <CatalogText text={i.variantLabel} />
                        </span>
                      )}
                    </span>

                    <div className="mt-1.5 flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => updateQuantity(i.id, i.quantity - 1)}
                        aria-label={t("cart.decreaseQuantity")}
                        className="flex h-9 w-9 items-center justify-center border border-gold/20 text-gold/70 hover:border-gold hover:text-gold"
                      >
                        <Minus size={10} />
                      </button>
                      <span className="min-w-[1.5ch] text-center text-white/60">{i.quantity}</span>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => updateQuantity(i.id, i.quantity + 1)}
                        aria-label={t("cart.increaseQuantity")}
                        className="flex h-9 w-9 items-center justify-center border border-gold/20 text-gold/70 hover:border-gold hover:text-gold"
                      >
                        <Plus size={10} />
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => removeItem(i.id)}
                        aria-label={t("cart.removeItem")}
                        className="ml-1 flex h-9 w-9 items-center justify-center text-white/30 hover:text-red-400"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                  <span className="whitespace-nowrap font-mono text-gold">
                    €{(i.price * i.quantity).toFixed(2)}
                  </span>
                </li>
              ))}
            </ul>

            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between text-white/70">
                <dt>{t("cart.subtotal")}</dt>
                <dd className="font-mono">€{total.toFixed(2)}</dd>
              </div>
              <div className="flex justify-between text-white/70">
                <dt>{t(fulfillment === "pickup" ? "checkout.pickupLabel" : "cart.shipping")}</dt>
                <dd className="font-mono">
                  {shipping === 0 ? t("cart.free") : `€${shipping.toFixed(2)}`}
                </dd>
              </div>
              <div className="mt-3 flex justify-between border-t border-gold/10 pt-3 text-base text-white">
                <dt>{t("cart.total")}</dt>
                <dd className="font-mono text-gold">€{grandTotal.toFixed(2)}</dd>
              </div>
            </dl>

            <p className="mt-4 text-xs text-white/60">{t("checkout.paymentSafety")}</p>
            <p className="mt-3 text-xs text-gold">
              {t(fulfillment === "pickup" ? "checkout.pickupHelp" : "checkout.deliveryEstimate")}
            </p>
            <PrivacyNotice purpose="checkout" />
            <button
              type="submit"
              disabled={
                submitting ||
                (!cardEnabled && !paypalEnabled) ||
                Boolean(cancelOrderId && !cancellation.isSuccess)
              }
              className="mt-6 w-full bg-gold py-3 text-sm font-bold uppercase tracking-wider text-black transition-colors hover:bg-gold-vivid disabled:opacity-50"
            >
              {submitting
                ? t("checkout.placingOrder")
                : t("checkout.continueWithTotal", {
                    total: new Intl.NumberFormat(i18n.language, {
                      style: "currency",
                      currency: "EUR",
                    }).format(grandTotal),
                  })}
            </button>

            <p className="mt-3 text-center text-xs text-white/40">
              <Link to="/shipping" className="underline">
                {t("footer.shipping")}
              </Link>
              {" · "}
              <Link to="/returns" className="underline">
                {t("footer.returns")}
              </Link>
              {" · "}
              <Link to="/privacy" className="underline">
                {t("footer.privacy")}
              </Link>
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-4 border-t border-gold/10 pt-4 text-white/50">
              <span className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider">
                <Lock size={13} className="text-gold" />
                {t("checkout.secureCheckout")}
              </span>
              <span className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider">
                <ShieldCheck size={13} className="text-gold" />
                {t("checkout.buyerProtection")}
              </span>
              <span className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider">
                <Truck size={13} className="text-gold" />
                {t("checkout.trackedDelivery")}
              </span>
            </div>
          </aside>
        </form>
        <div className="mobile-checkout-bar fixed inset-x-0 bottom-0 z-50 border-t border-gold/30 bg-black px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
          <div className="mx-auto flex max-w-lg items-center gap-3">
            <div className="shrink-0 text-sm text-white/70">
              {t("cart.total")}
              <strong className="block text-lg text-gold">
                {new Intl.NumberFormat(i18n.language, {
                  style: "currency",
                  currency: "EUR",
                }).format(grandTotal)}
              </strong>
            </div>
            <button
              type="submit"
              form="quick-checkout-form"
              disabled={
                submitting ||
                (!cardEnabled && !paypalEnabled) ||
                Boolean(cancelOrderId && !cancellation.isSuccess)
              }
              className="min-h-12 flex-1 rounded-lg bg-gold px-3 py-3 text-sm font-bold text-black disabled:opacity-50"
            >
              {submitting ? t("checkout.placingOrder") : t("checkout.placeOrder")}
            </button>
          </div>
        </div>
      </section>
    </PageLayout>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  required,
  className,
  autoComplete,
  error,
  list,
  inputMode,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  className?: string;
  autoComplete?: string;
  error?: string;
  list?: string;
  inputMode?: "numeric" | "text";
}) {
  const id = useId();
  return (
    <label className={`block ${className ?? ""}`}>
      <span className="mb-1 block text-xs uppercase tracking-wider text-gold/70">{label}</span>
      <input
        id={id}
        name={autoComplete?.split(" ").at(-1) ?? id}
        list={list}
        inputMode={inputMode}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        type={type}
        value={value}
        required={required}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full border bg-[#1A1A1A] px-3 py-2 text-sm text-white outline-none focus:border-gold ${
          error ? "border-red-500" : "border-gold/20"
        }`}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-red-400">
          {error}
        </p>
      )}
    </label>
  );
}
