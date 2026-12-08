import { useAuthStore } from "@/stores/authStore";
import { useEffect } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { PageLayout } from "@/components/layout/PageLayout";
import { refreshCheckoutPayment } from "@/lib/payments.functions";
import { finishAttempt } from "@/lib/checkout-attempt";

export const Route = createFileRoute("/checkout_/complete")({
  validateSearch: (input) => z.object({ orderId: z.string().uuid() }).parse(input),
  head: () => ({
    meta: [{ title: "Order confirmation — KAPTAN" }, { name: "robots", content: "noindex" }],
  }),
  component: CheckoutComplete,
});

function CheckoutComplete() {
  const { t } = useTranslation();
  const { orderId } = Route.useSearch();
  const userId = useAuthStore((s) => s.user?.id);
  const verify = useServerFn(refreshCheckoutPayment);
  const receipt = useQuery({
    queryKey: ["checkout-receipt", userId, orderId],
    queryFn: () => verify({ data: { orderId } }),
    retry: 2,
    refetchInterval: (q) =>
      q.state.data?.paymentStatus === "pending" && q.state.dataUpdateCount < 12 ? 5000 : false,
  });
  const paid = receipt.data?.paymentStatus === "paid";
  const failed = receipt.data?.paymentStatus === "failed";
  useEffect(() => {
    if (paid) finishAttempt(orderId);
  }, [paid, orderId]);
  return (
    <PageLayout>
      <section className="mx-auto max-w-xl px-4 py-20 text-center" aria-live="polite">
        <h1 className="font-serif text-3xl text-white">
          {t(
            paid
              ? "checkout.confirmedTitle"
              : failed
                ? "checkout.paymentFailedTitle"
                : "checkout.confirmingTitle",
          )}
        </h1>
        {paid && receipt.data && (
          <p className="mt-4 text-gold">
            {receipt.data.orderNumber} · €{Number(receipt.data.total).toFixed(2)}
          </p>
        )}
        <p className="mt-4 text-white/80">
          {receipt.error
            ? receipt.error.message
            : t(
                paid
                  ? receipt.data?.fulfillment === "pickup"
                    ? "checkout.pickupConfirmed"
                    : "checkout.confirmedBody"
                  : failed
                    ? "checkout.paymentFailedBody"
                    : "checkout.confirmingBody",
              )}
        </p>
        {!paid && (
          <button
            className="mt-6 border border-gold px-5 py-3 text-gold"
            onClick={() => receipt.refetch()}
          >
            {t("checkout.checkPayment")}
          </button>
        )}
        {paid && !userId && (
          <div className="mt-6 rounded-xl border border-gold/20 p-5">
            <p className="text-sm text-white/70">{t("checkout.registerAfterPurchase")}</p>
            <Link
              to="/auth"
              search={{ mode: "signup" }}
              className="mt-3 inline-block rounded-lg bg-gold px-5 py-3 font-semibold text-black"
            >
              {t("auth.register")}
            </Link>
          </div>
        )}
        <div className="mt-8 flex flex-wrap justify-center gap-6">
          {!paid && (
            <Link to="/cart" className="text-gold underline">
              {t("checkout.backToCart")}
            </Link>
          )}
          <Link to="/products" className="text-gold underline">
            {t("cart.continueShopping")}
          </Link>
          <Link to="/contact" className="text-gold underline">
            {t("footer.contact")}
          </Link>
        </div>
      </section>
    </PageLayout>
  );
}
