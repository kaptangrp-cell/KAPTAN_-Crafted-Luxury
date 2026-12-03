import { BrandMotionVideo } from "@/components/media/BrandMotionVideo";
import { translateCatalogText } from "@/lib/catalog-translation";
import { productBenefitKey } from "@/lib/brand-product";
import { collectionForCategory } from "@/lib/catalog-collections";
import { galleryForColor, mediaDetails } from "@/lib/product-media";
import { optionParts } from "@/lib/product-options";
import { ProductOptionPicker } from "@/components/product/ProductOptionPicker";
import { CatalogText } from "@/components/common/CatalogText";
import { ProductFacts } from "@/components/product/ProductFacts";
import { useEffect, useRef, useState } from "react";
import { createFileRoute, notFound, Link, useNavigate } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ShoppingBag,
  Minus,
  Plus,
  ShieldCheck,
  Truck,
  Leaf,
  Heart,
  CreditCard,
  Play,
  Star,
  Sparkles,
  BadgeCheck,
  PenLine,
  ZoomIn,
  ChevronLeft,
  ChevronRight,
  Flame,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import {
  getProductBySlug,
  getRelatedProducts,
  getProductsByIds,
  getProductInsights,
} from "@/lib/products.functions";
import { toggleWishlist } from "@/lib/wishlist.functions";
import { getProductReviews, submitProductReview } from "@/lib/reviews.functions";
import { trackProductView, getRecentlyViewedIds } from "@/lib/recentlyViewed";
import { PageLayout } from "@/components/layout/PageLayout";
import { Price } from "@/components/common/Price";
import { ProductCard } from "@/components/product/ProductCard";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCartStore } from "@/stores/cartStore";
import { useAuthStore } from "@/stores/authStore";
import { useUIStore } from "@/stores/uiStore";

function productQueryOptions(slug: string) {
  return queryOptions({
    queryKey: ["product", slug],
    queryFn: () => getProductBySlug({ data: { slug } }),
  });
}

function relatedProductsQueryOptions(categoryId: string | null | undefined, excludeId: string) {
  return queryOptions({
    queryKey: ["related-products", categoryId, excludeId],
    queryFn: () =>
      getRelatedProducts({ data: { categoryId, excludeProductId: excludeId, limit: 4 } }),
    enabled: Boolean(categoryId),
  });
}

function recentlyViewedQueryOptions(ids: string[]) {
  return queryOptions({
    queryKey: ["recently-viewed", ids],
    queryFn: () => getProductsByIds({ data: { ids } }),
    enabled: ids.length > 0,
  });
}

function insightsQueryOptions(productId: string) {
  return queryOptions({
    queryKey: ["product-insights", productId],
    queryFn: () => getProductInsights({ data: { productId } }),
  });
}

function reviewsQueryOptions(productId: string) {
  return queryOptions({
    queryKey: ["product-reviews", productId],
    queryFn: () => getProductReviews({ data: { productId } }),
  });
}

export const Route = createFileRoute("/products_/$slug")({
  loader: async ({ context, params }) => {
    try {
      await context.queryClient.ensureQueryData(productQueryOptions(params.slug));
    } catch {
      throw notFound();
    }
  },
  head: ({ params }) => ({
    meta: [{ title: `${params.slug} — KAPTAN` }],
  }),
  component: ProductDetailPage,
});

function ProductDetailPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { slug } = Route.useParams();
  const { data } = useSuspenseQuery(productQueryOptions(slug));

  const product = data?.product as never as {
    id: string;
    name: string;
    slug: string;
    price: number;
    compare_at_price: number | null;
    short_description: string | null;
    full_description: string | null;
    specifications: unknown;
    stock_quantity: number | null;
    is_available: boolean | null;
    tags: string[] | null;
    category_id: string | null;
    average_rating: number | null;
    review_count: number | null;
    product_images: {
      id: string;
      url: string;
      alt_text: string | null;
      sort_order?: number | null;
      media_type?: "image" | "video" | null;
    }[];
    product_variants: {
      id: string;
      stock_quantity: number | null;
      variant_type: string;
      variant_value: string;
      price_modifier: number | null;
      is_available: boolean | null;
    }[];
    categories: { name: string; slug: string } | null;
  };

  const [galleryColor, setGalleryColor] = useState("");
  const [qty, setQty] = useState(1);
  const [activeMedia, setActiveMedia] = useState(0);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [wishlisted, setWishlisted] = useState(false);
  const [wishlistLoading, setWishlistLoading] = useState(false);

  const addItem = useCartStore((s) => s.addItem);
  const openCart = useUIStore((s) => s.openCart);
  const user = useAuthStore((s) => s.user);
  const qc = useQueryClient();
  const toggleWishlistFn = useServerFn(toggleWishlist);

  const { data: relatedData } = useQuery(
    relatedProductsQueryOptions(product.category_id, product.id),
  );
  const relatedProducts = relatedData?.products ?? [];

  const [recentIds, setRecentIds] = useState<string[]>([]);

  useEffect(() => {
    trackProductView(product.id);
    setRecentIds(getRecentlyViewedIds(product.id, 8));
  }, [product.id]);

  const { data: recentlyViewedData } = useQuery(recentlyViewedQueryOptions(recentIds));
  const recentlyViewedProducts = recentlyViewedData?.products ?? [];

  const { data: insightsData } = useQuery(insightsQueryOptions(product.id));
  const soldLast30Days = insightsData?.soldLast30Days ?? 0;
  const frequentlyBoughtWith = (insightsData?.frequentlyBoughtWith ?? []).filter(
    (p) => !p.product_variants?.length && p.is_available !== false && p.stock_quantity !== 0,
  );

  const [bundleSelection, setBundleSelection] = useState<Set<string>>(new Set());

  useEffect(() => {
    setBundleSelection(new Set(frequentlyBoughtWith.map((p) => p.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frequentlyBoughtWith.length]);

  function toggleBundleItem(id: string) {
    setBundleSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleAddBundleToCart() {
    if (cannotPurchase) return;
    addItem(product as never, variant as never, 1, firstImage.url);
    let added = 1;

    for (const companion of frequentlyBoughtWith) {
      if (!bundleSelection.has(companion.id)) continue;
      const companionImage =
        (companion as unknown as { product_images?: { url: string }[] }).product_images?.[0]?.url ??
        "https://images.unsplash.com/photo-1602028915047-37269d1a73f7?w=400&q=80";
      addItem(companion as never, null, 1, companionImage);
      added += 1;
    }

    toast.success(t("pdp.bundleAddedToast", { count: added }));
    openCart();
  }

  const family = collectionForCategory(product.categories ?? {});
  const careInstructions = t(
    family === "salt"
      ? "brand.saltCare"
      : family === "leather"
        ? "pdp.careInstructions"
        : "brand.generalCare",
    { returnObjects: true },
  ) as string[];

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const inlineVideo = useRef<HTMLVideoElement>(null);
  const mediaOpener = useRef<HTMLButtonElement | null>(null);
  function openMedia(event: React.MouseEvent<HTMLButtonElement>) {
    mediaOpener.current = event.currentTarget;
    inlineVideo.current?.pause();
    setLightboxOpen(true);
  }

  const { data: reviewsData } = useQuery(reviewsQueryOptions(product.id));
  const reviews = reviewsData?.reviews ?? [];
  const reviewSummary = reviewsData?.summary ?? {
    count: product.review_count ?? 0,
    average: product.average_rating ?? 0,
    ratingCounts: [0, 0, 0, 0, 0],
  };

  const submitReviewFn = useServerFn(submitProductReview);
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewTitle, setReviewTitle] = useState("");
  const [reviewBody, setReviewBody] = useState("");
  const [submittingReview, setSubmittingReview] = useState(false);

  function openReviewDialog() {
    if (!user) {
      toast.error(t("pdp.signInToReviewToast"));
      return;
    }
    setReviewDialogOpen(true);
  }

  async function handleSubmitReview(e: React.FormEvent) {
    e.preventDefault();

    if (reviewRating < 1) {
      toast.error(t("pdp.selectStarRatingToast"));
      return;
    }

    try {
      setSubmittingReview(true);
      const result = await submitReviewFn({
        data: {
          productId: product.id,
          rating: reviewRating,
          title: reviewTitle || undefined,
          body: reviewBody || undefined,
        },
      });
      toast.success(result.isVerified ? t("pdp.reviewVerifiedToast") : t("pdp.reviewThanksToast"));
      setReviewDialogOpen(false);
      setReviewRating(0);
      setReviewTitle("");
      setReviewBody("");
      qc.invalidateQueries({ queryKey: ["product-reviews", product.id] });
      qc.invalidateQueries({ queryKey: ["product", slug] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("pdp.reviewSubmitFailedToast"));
    } finally {
      setSubmittingReview(false);
    }
  }

  const filteredMedia = galleryForColor(
    product.product_images ?? [],
    product.specifications,
    galleryColor,
  );
  const details = mediaDetails(product.specifications);
  const media = filteredMedia.length
    ? filteredMedia
    : [
        {
          id: "ph",
          url: "/product-placeholder.svg",
          alt_text: product.name,
          media_type: "image" as const,
        },
      ];

  const active = media[activeMedia] ?? media[0];
  const firstImage = media.find((m) => m.media_type !== "video") ?? media[0];

  const variants = product.product_variants ?? [];
  const availableVariants = variants.filter(
    (v) => v.is_available !== false && v.stock_quantity !== 0,
  );
  const variant =
    variants.find((v) => v.id === variantId) ??
    (availableVariants.length === 1 ? availableVariants[0] : null);
  useEffect(() => {
    setVariantId(null);
    setGalleryColor("");
    setActiveMedia(0);
    setQty(1);
  }, [product.id]);
  const colorImages = Object.fromEntries(
    variants.map((v) => {
      const color = optionParts(v).color ?? "";
      return [
        color,
        galleryForColor(product.product_images ?? [], product.specifications, color).find(
          (m) =>
            m.media_type !== "video" &&
            details.some((d) => d.url === m.url && d.color.toLowerCase() === color.toLowerCase()),
        )?.url ?? "",
      ];
    }),
  );
  const finalPrice = Number(product.price) + Number(variant?.price_modifier ?? 0);
  const maxQty = Math.min(50, product.stock_quantity ?? 50, variant?.stock_quantity ?? 50);
  const outOfStock =
    product.is_available === false || maxQty === 0 || variant?.is_available === false;
  const needsOption = variants.length > 0 && !variant;
  const cannotPurchase = outOfStock || needsOption;

  useEffect(() => {
    setQty((current) => Math.max(1, Math.min(current, maxQty)));
  }, [maxQty]);

  function handleAdd() {
    if (cannotPurchase) return;
    addItem(product as never, variant as never, qty, firstImage.url);
    toast.success(
      t("products.addedToCartToast", { name: translateCatalogText(product.name, i18n.language) }),
    );
    openCart();
  }

  async function handleWishlistToggle() {
    if (!user) {
      toast.error(t("products.signInToWishlistToast"));
      return;
    }

    try {
      setWishlistLoading(true);
      const result = await toggleWishlistFn({ data: { productId: product.id } });
      setWishlisted(result.saved);
      toast.success(
        result.saved ? t("products.addedToWishlistToast") : t("products.removedFromWishlistToast"),
      );
      qc.invalidateQueries({ queryKey: ["wishlist"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("products.wishlistFailedToast"));
    } finally {
      setWishlistLoading(false);
    }
  }

  function handleBuyNow() {
    if (cannotPurchase) return;
    addItem(product as never, variant as never, qty, firstImage.url);
    toast.success(
      t("products.addedToCartToast", { name: translateCatalogText(product.name, i18n.language) }),
    );
    navigate({ to: "/checkout" });
  }

  return (
    <PageLayout>
      <section className="mx-auto max-w-7xl px-4 pb-36 pt-10 md:px-6">
        <nav className="mb-6 text-xs text-white/50">
          <Link to="/" className="hover:text-gold">
            {t("pdp.breadcrumbHome")}
          </Link>{" "}
          /{" "}
          <Link to="/products" className="hover:text-gold">
            {t("pdp.breadcrumbShop")}
          </Link>
          {product.categories && (
            <>
              {" "}
              /{" "}
              <span className="text-gold/70">
                <CatalogText text={product.categories.name} />
              </span>
            </>
          )}
        </nav>

        <div className="grid min-w-0 gap-10 md:grid-cols-2">
          <div className="min-w-0">
            <div className="product-media-stage relative overflow-hidden border border-gold/10 bg-[#151515]">
              {active.media_type === "video" ? (
                <video
                  ref={inlineVideo}
                  key={active.url}
                  src={active.url}
                  poster={media.find((item) => item.media_type !== "video")?.url}
                  controls
                  playsInline
                  preload="metadata"
                  className="h-full w-full object-contain"
                />
              ) : (
                <button
                  type="button"
                  className="block h-full w-full cursor-zoom-in"
                  onClick={openMedia}
                  aria-label={t("pdp.openMedia")}
                >
                  <img
                    key={active.url}
                    src={active.url}
                    alt={
                      details.find((d) => d.url === active.url)?.alt ||
                      active.alt_text ||
                      product.name
                    }
                    className="h-full w-full object-contain"
                  />
                </button>
              )}
              <button
                type="button"
                onClick={openMedia}
                aria-label={t("pdp.openMedia")}
                className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full border border-gold/40 bg-black/80 text-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
              >
                <ZoomIn size={20} />
              </button>
            </div>

            {details.find((d) => d.url === active.url)?.view && (
              <p className="mt-2 text-center text-xs text-white/60">
                {galleryColor} · {details.find((d) => d.url === active.url)?.view}
              </p>
            )}
            {media.length > 1 && (
              <div className="mt-3 flex max-w-full gap-2 overflow-x-auto pb-2">
                {media.map((item, i) => (
                  <button
                    key={item.id ?? item.url}
                    aria-label={
                      details.find((d) => d.url === item.url)?.view ||
                      `${t("catalog.view")} ${i + 1}`
                    }
                    aria-pressed={i === activeMedia}
                    onClick={() => setActiveMedia(i)}
                    className={`relative h-20 w-20 flex-shrink-0 overflow-hidden border ${
                      i === activeMedia ? "border-gold" : "border-gold/20"
                    }`}
                  >
                    {item.media_type === "video" ? (
                      <>
                        <video
                          src={item.url}
                          className="h-full w-full object-contain"
                          muted
                          playsInline
                          preload="metadata"
                        />
                        <span className="media-hero absolute inset-0 flex items-center justify-center bg-black/40 text-gold">
                          <Play size={18} />
                        </span>
                      </>
                    ) : (
                      <img src={item.url} alt="" className="h-full w-full object-contain" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-gold/70">
              <CatalogText text={product.categories?.name ?? t("pdp.defaultCategory")} />
            </p>

            <h1 className="mt-2 font-serif text-3xl font-semibold text-white md:text-4xl">
              <CatalogText text={product.name} />
            </h1>

            <p className="mt-3 text-sm leading-relaxed text-white/60">
              <span className="mb-2 block font-serif text-xl text-gold">
                {t(productBenefitKey(product.name))}
              </span>
              <CatalogText text={product.short_description} />
            </p>

            <ProductFacts
              specifications={product.specifications}
              variants={product.product_variants}
            />

            {reviewSummary.count > 0 && (
              <a href="#reviews" className="mt-3 flex w-fit items-center gap-2 hover:opacity-80">
                <div className="flex gap-0.5">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star
                      key={i}
                      size={14}
                      className={
                        i < Math.round(reviewSummary.average)
                          ? "fill-gold text-gold"
                          : "text-gold/20"
                      }
                    />
                  ))}
                </div>
                <span className="text-xs text-white/50 underline-offset-2 hover:underline">
                  {reviewSummary.count > 0 ? reviewSummary.average.toFixed(1) : "—"} (
                  {t("pdp.reviewsCount", { count: reviewSummary.count })})
                </span>
              </a>
            )}

            <div className="mt-5 flex items-baseline gap-3">
              <Price amount={finalPrice} className="font-mono text-3xl font-bold text-gold" />

              {product.compare_at_price && product.compare_at_price > finalPrice && (
                <Price
                  amount={product.compare_at_price}
                  className="font-mono text-lg text-white/40 line-through"
                />
              )}
            </div>

            <Link to="/shipping" className="mt-2 block text-xs text-white/60 hover:text-gold">
              {t("catalog.delivery")}
            </Link>
            {!outOfStock && (
              <p className="mt-2 text-sm text-white/70">{t("checkout.deliveryEstimate")}</p>
            )}
            <p className="mt-2 text-sm">
              {outOfStock ? (
                <span className="text-red-400">{t("pdp.outOfStock")}</span>
              ) : (
                <span className="text-green-400">
                  {product.stock_quantity !== null
                    ? t("pdp.inStockWithCount", {
                        count: Math.min(
                          product.stock_quantity,
                          variant?.stock_quantity ?? product.stock_quantity,
                        ),
                      })
                    : t("pdp.inStock")}
                </span>
              )}
            </p>

            {soldLast30Days > 0 && (
              <p className="mt-1.5 flex items-center gap-1.5 text-xs text-gold/80">
                <Flame size={13} />
                {t("pdp.soldRecently", { count: soldLast30Days })}
              </p>
            )}

            <div id="product-options" className="scroll-mt-48">
              <ProductOptionPicker
                key={product.id}
                options={variants}
                selectedId={variant?.id ?? null}
                basePrice={Number(product.price)}
                colorImages={colorImages}
                onColorChange={(color) => {
                  setGalleryColor(color);
                  setActiveMedia(0);
                }}
                onChange={(id) => {
                  setVariantId(id);
                  setActiveMedia(0);
                  const selected = variants.find((v) => v.id === id);
                  if (selected) setGalleryColor(optionParts(selected).color ?? "");
                }}
              />
            </div>
            <div className="mt-6">
              <h3 className="mb-2 text-xs uppercase tracking-wider text-gold/70">
                {t("pdp.numberOfUnits")}
              </h3>

              <div className="flex w-fit items-center border border-gold/30">
                <button
                  aria-label={t("cart.decreaseQuantity")}
                  onClick={() => setQty(Math.max(1, qty - 1))}
                  disabled={qty <= 1}
                  className="px-3 py-2 text-gold disabled:opacity-30"
                >
                  <Minus size={16} />
                </button>

                <span className="min-w-[3ch] px-4 text-center text-white">{qty}</span>

                <button
                  aria-label={t("cart.increaseQuantity")}
                  onClick={() => setQty(Math.min(maxQty, qty + 1))}
                  disabled={qty >= maxQty}
                  className="px-3 py-2 text-gold disabled:opacity-30"
                >
                  <Plus size={16} />
                </button>
              </div>
              {qty >= maxQty && maxQty > 0 && (
                <p className="mt-1 text-xs text-gold-dark/70">{t("pdp.maxStockReached")}</p>
              )}
            </div>

            {needsOption && <p className="mt-4 text-sm text-gold">{t("buyer.chooseFirst")}</p>}
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <button
                onClick={handleAdd}
                disabled={cannotPurchase}
                className="flex items-center justify-center gap-2 border border-gold bg-transparent py-3 text-sm font-bold uppercase tracking-wider text-gold transition-colors hover:bg-gold hover:text-black disabled:opacity-50"
              >
                <ShoppingBag size={16} />
                {t("products.addToCart")}
              </button>

              <button
                onClick={handleBuyNow}
                disabled={cannotPurchase}
                className="flex items-center justify-center gap-2 bg-gold py-3 text-sm font-bold uppercase tracking-wider text-black transition-colors hover:bg-gold-vivid disabled:opacity-50"
              >
                <CreditCard size={16} />
                {t("checkout.buyNow")}
              </button>
            </div>

            <button
              onClick={handleWishlistToggle}
              disabled={wishlistLoading}
              className="mt-3 flex items-center gap-2 text-sm text-gold/80 hover:text-gold disabled:opacity-50"
            >
              <Heart size={16} className={wishlisted ? "fill-gold text-gold" : ""} />
              {wishlisted ? t("pdp.savedToWishlist") : t("pdp.saveForLater")}
            </button>

            <div className="mt-8 grid grid-cols-3 gap-3 border-y border-gold/10 py-4 text-xs">
              <div className="flex flex-col items-center gap-1 text-center text-white/70">
                <ShieldCheck size={20} className="text-gold" />
                {t("pdp.authentic")}
              </div>
              <div className="flex flex-col items-center gap-1 text-center text-white/70">
                <Truck size={20} className="text-gold" />
                {t("pdp.fastShipping")}
              </div>
              <div className="flex flex-col items-center gap-1 text-center text-white/70">
                <Leaf size={20} className="text-gold" />
                {t("pdp.handcrafted")}
              </div>
            </div>

            {family === "leather" && (
              <div className="mt-6 rounded-xl border border-gold/20 p-5">
                <h3 className="font-serif text-xl text-gold">{t("brand.ageTitle")}</h3>
                <p className="mt-3 text-sm leading-relaxed text-white/65">{t("brand.ageBody")}</p>
                <Link to="/contact" className="mt-3 inline-block text-sm text-gold underline">
                  {t("brand.support")}
                </Link>
              </div>
            )}
            {product.slug === "himalayan-salt-fire-bowl-lamp-with-crystal-balls" && (
              <div className="mt-8">
                <BrandMotionVideo
                  name={
                    i18n.language.startsWith("de") ? "10-fire-bowl-lamp-DE" : "10-fire-bowl-lamp-EN"
                  }
                  title={t("brandFilms.fireBowl")}
                />
              </div>
            )}
            {product.full_description && (
              <div className="mt-8">
                <h3 className="mb-2 font-serif text-lg text-white">
                  {t("pdp.descriptionDetails")}
                </h3>
                <p className="whitespace-pre-line text-sm leading-relaxed text-white/70">
                  <CatalogText text={product.full_description} />
                </p>
              </div>
            )}

            <div className="mt-8 border border-gold/15 bg-[#1A1A1A] p-4">
              <h3 className="flex items-center gap-2 font-serif text-lg text-white">
                <Sparkles size={16} className="text-gold" />
                {t("pdp.careInstructionsTitle")}
              </h3>
              <ul className="mt-3 space-y-2 text-sm leading-relaxed text-white/60">
                {careInstructions.map((line) => (
                  <li key={line} className="flex gap-2">
                    <span className="text-gold">•</span>
                    <span>
                      <CatalogText text={line} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-8 border border-gold/15 bg-[#1A1A1A] p-4">
              <h3 className="font-serif text-lg text-white">{t("pdp.paymentMethodsTitle")}</h3>
              <p className="mt-2 text-sm text-white/60">{t("pdp.paymentMethodsBody")}</p>
            </div>
          </div>
        </div>

        {frequentlyBoughtWith.length > 0 && (
          <div className="mt-16 border-t border-gold/10 pt-12">
            <h2 className="mb-6 font-serif text-2xl font-bold text-white">
              {t("pdp.frequentlyBoughtTogether")}
            </h2>

            <div className="flex flex-col gap-6 md:flex-row md:items-center">
              <div className="flex flex-1 flex-wrap items-center gap-4">
                <div className="flex flex-col items-center gap-2">
                  <div className="h-20 w-20 overflow-hidden border border-gold/30 bg-[#1A1A1A]">
                    <img
                      src={firstImage.url}
                      alt={translateCatalogText(product.name, i18n.language)}
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <p className="max-w-[90px] text-center text-xs text-white/70">
                    {t("pdp.thisItem")}
                  </p>
                </div>

                {frequentlyBoughtWith.map((companion) => {
                  const companionImage =
                    (companion as unknown as { product_images?: { url: string }[] })
                      .product_images?.[0]?.url ??
                    "https://images.unsplash.com/photo-1602028915047-37269d1a73f7?w=200&q=80";
                  const selected = bundleSelection.has(companion.id);

                  return (
                    <label
                      key={companion.id}
                      className="flex cursor-pointer flex-col items-center gap-2"
                    >
                      <span className="text-lg text-gold/40">+</span>
                      <div
                        className={`relative h-20 w-20 overflow-hidden border ${
                          selected ? "border-gold" : "border-gold/20 opacity-50"
                        }`}
                      >
                        <img
                          src={companionImage}
                          alt={companion.name}
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleBundleItem(companion.id)}
                        className="accent-gold"
                      />
                      <p className="max-w-[90px] text-center text-xs text-white/70">
                        <CatalogText text={companion.name} />
                      </p>
                      <Price
                        amount={Number(companion.price)}
                        className="font-mono text-xs text-gold"
                      />
                    </label>
                  );
                })}
              </div>

              <div className="border-t border-gold/10 pt-4 md:w-56 md:border-l md:border-t-0 md:pl-6 md:pt-0">
                <p className="text-xs uppercase tracking-wider text-gold/70">
                  {t("pdp.bundleTotal")}
                </p>
                <Price
                  amount={
                    finalPrice +
                    frequentlyBoughtWith
                      .filter((c) => bundleSelection.has(c.id))
                      .reduce((s, c) => s + Number(c.price), 0)
                  }
                  className="mt-1 block font-mono text-2xl text-gold"
                />
                <button
                  onClick={handleAddBundleToCart}
                  disabled={cannotPurchase}
                  className="mt-3 w-full bg-gold py-2.5 text-sm font-bold uppercase tracking-wider text-black transition-colors hover:bg-gold-vivid disabled:opacity-50"
                >
                  {t(needsOption ? "products.chooseOptions" : "pdp.addBundleToCart")}
                </button>
              </div>
            </div>
          </div>
        )}

        <div id="reviews" className="mt-16 scroll-mt-24 border-t border-gold/10 pt-12">
          <div className="flex flex-col gap-8 md:flex-row md:gap-12">
            <div className="md:w-72 md:flex-shrink-0">
              <h2 className="font-serif text-2xl font-bold text-white">
                {t("pdp.customerReviews")}
              </h2>

              <div className="mt-4 flex items-end gap-3">
                <span className="font-serif text-5xl font-bold text-gold">
                  {reviewSummary.count > 0 ? reviewSummary.average.toFixed(1) : "—"}
                </span>
                <div className="pb-1">
                  <div className="flex gap-0.5">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Star
                        key={i}
                        size={16}
                        className={
                          i < Math.round(reviewSummary.average)
                            ? "fill-gold text-gold"
                            : "text-gold/20"
                        }
                      />
                    ))}
                  </div>
                  <p className="mt-1 text-xs text-white/50">
                    {t("pdp.basedOnReviews", { count: reviewSummary.count })}
                  </p>
                </div>
              </div>

              <div className="mt-5 space-y-1.5">
                {[5, 4, 3, 2, 1].map((star) => {
                  const starCount = reviewSummary.ratingCounts[star - 1] ?? 0;
                  const pct = reviewSummary.count ? (starCount / reviewSummary.count) * 100 : 0;
                  return (
                    <div key={star} className="flex items-center gap-2 text-xs text-white/60">
                      <span className="w-8">{t("pdp.starLabel", { count: star })}</span>
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                        <div className="h-full bg-gold" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="w-6 text-right text-white/40">{starCount}</span>
                    </div>
                  );
                })}
              </div>

              <button
                onClick={openReviewDialog}
                className="mt-6 flex w-full items-center justify-center gap-2 border border-gold px-4 py-2.5 text-sm font-semibold text-gold transition-colors hover:bg-gold hover:text-black"
              >
                <PenLine size={16} />
                {t("pdp.writeAReview")}
              </button>
            </div>

            <div className="flex-1 space-y-6">
              {reviews.length === 0 ? (
                <div className="flex min-h-[200px] flex-col items-center justify-center border border-dashed border-gold/20 bg-[#1A1A1A] px-6 text-center">
                  <p className="text-white/60">{t("pdp.noReviewsYet")}</p>
                  <p className="mt-1 text-sm text-white/40">{t("pdp.beFirstReview")}</p>
                </div>
              ) : (
                reviews.map((r) => (
                  <div key={r.id} className="border-b border-gold/10 pb-6 last:border-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex gap-0.5">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star
                            key={i}
                            size={13}
                            className={i < r.rating ? "fill-gold text-gold" : "text-gold/20"}
                          />
                        ))}
                      </div>
                      {r.isVerified && (
                        <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-gold">
                          <BadgeCheck size={13} />
                          {t("pdp.verifiedPurchase")}
                        </span>
                      )}
                    </div>

                    {r.title && (
                      <h4 className="mt-2 font-serif text-base font-semibold text-white">
                        {r.title}
                      </h4>
                    )}

                    {r.body && (
                      <p className="mt-1.5 text-sm leading-relaxed text-white/70">{r.body}</p>
                    )}

                    <p className="mt-2 text-xs text-white/40">
                      {r.reviewerName} ·{" "}
                      {new Date(r.createdAt ?? "").toLocaleDateString(
                        i18n.language === "de" ? "de-DE" : "en-GB",
                        { year: "numeric", month: "short", day: "numeric" },
                      )}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {relatedProducts.length > 0 && (
          <div className="mt-16">
            <div className="mb-8 text-center">
              <h2 className="font-serif text-2xl font-bold text-white md:text-3xl">
                {t("pdp.youMayAlsoLike")}
              </h2>
              <div className="mx-auto mt-3 h-0.5 w-12 bg-gold" />
            </div>

            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {relatedProducts.map((p) => (
                <ProductCard key={p.id} product={p as never} />
              ))}
            </div>
          </div>
        )}

        {recentlyViewedProducts.length > 0 && (
          <div className="mt-16 border-t border-gold/10 pt-12">
            <h2 className="mb-8 font-serif text-xl font-semibold text-white">
              {t("pdp.recentlyViewed")}
            </h2>

            <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-4">
              {recentlyViewedProducts.map((p) => (
                <ProductCard key={p.id} product={p as never} />
              ))}
            </div>
          </div>
        )}
      </section>

      <Dialog open={reviewDialogOpen} onOpenChange={setReviewDialogOpen}>
        <DialogContent className="border border-gold/20 bg-[#1A1A1A] text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-serif text-xl text-white">
              {t("pdp.writeAReview")}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSubmitReview} className="space-y-4">
            <div>
              <span className="mb-2 block text-xs uppercase tracking-wider text-gold/70">
                {t("pdp.yourRating")}
              </span>
              <div className="flex gap-1">
                {Array.from({ length: 5 }).map((_, i) => {
                  const value = i + 1;
                  return (
                    <button
                      type="button"
                      key={value}
                      onClick={() => setReviewRating(value)}
                      aria-label={t("pdp.starLabel", { count: value })}
                      className="p-1"
                    >
                      <Star
                        size={26}
                        className={value <= reviewRating ? "fill-gold text-gold" : "text-gold/20"}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-wider text-gold/70">
                {t("pdp.titleOptional")}
              </span>
              <input
                value={reviewTitle}
                onChange={(e) => setReviewTitle(e.target.value)}
                maxLength={120}
                placeholder={t("pdp.titlePlaceholder")}
                className="w-full border border-gold/20 bg-black px-3 py-2 text-sm text-white outline-none focus:border-gold"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-wider text-gold/70">
                {t("pdp.reviewOptional")}
              </span>
              <textarea
                value={reviewBody}
                onChange={(e) => setReviewBody(e.target.value)}
                maxLength={2000}
                rows={4}
                placeholder={t("pdp.reviewPlaceholder")}
                className="w-full border border-gold/20 bg-black p-3 text-sm text-white outline-none focus:border-gold"
              />
            </label>

            <button
              type="submit"
              disabled={submittingReview}
              className="w-full bg-gold py-3 text-sm font-bold uppercase tracking-wider text-black transition-colors hover:bg-gold-vivid disabled:opacity-50"
            >
              {submittingReview ? t("pdp.submitting") : t("pdp.submitReview")}
            </button>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={lightboxOpen} onOpenChange={setLightboxOpen}>
        <DialogContent
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            mediaOpener.current?.focus();
          }}
          className="media-hero product-lightbox left-0 top-0 z-[100] max-w-none translate-x-0 translate-y-0 gap-3 rounded-none border-0 bg-black text-white sm:rounded-none"
          onKeyDown={(e) => {
            if (e.target instanceof HTMLVideoElement) return;
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              setActiveMedia(
                (activeMedia + (e.key === "ArrowRight" ? 1 : -1) + media.length) % media.length,
              );
            }
          }}
        >
          <DialogTitle className="truncate pr-14 text-base leading-6">
            <CatalogText text={product.name} />
          </DialogTitle>
          <div className="min-h-0 min-w-0 overflow-hidden">
            {active.media_type === "video" ? (
              <video
                key={active.url}
                src={active.url}
                poster={media.find((item) => item.media_type !== "video")?.url}
                controls
                playsInline
                preload="metadata"
                className="block h-full w-full object-contain"
              />
            ) : (
              <img
                src={active.url}
                alt={
                  details.find((d) => d.url === active.url)?.alt || active.alt_text || product.name
                }
                className="block h-full w-full object-contain"
              />
            )}
          </div>
          <div className="flex items-center justify-center gap-6">
            <button
              type="button"
              disabled={media.length < 2}
              onClick={() => setActiveMedia((activeMedia - 1 + media.length) % media.length)}
              aria-label={t("pdp.previousImageAriaLabel")}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-gold/40 text-gold disabled:opacity-30"
            >
              <ChevronLeft size={22} />
            </button>
            <span aria-live="polite" className="text-sm tabular-nums">
              {activeMedia + 1} / {media.length}
            </span>
            <button
              type="button"
              disabled={media.length < 2}
              onClick={() => setActiveMedia((activeMedia + 1) % media.length)}
              aria-label={t("pdp.nextImageAriaLabel")}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-gold/40 text-gold disabled:opacity-30"
            >
              <ChevronRight size={22} />
            </button>
          </div>
        </DialogContent>
      </Dialog>

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "Product",
            name: product.name,
            description: product.short_description ?? product.full_description ?? undefined,
            image: media.filter((m) => m.media_type !== "video").map((m) => m.url),
            sku: product.id,
            brand: { "@type": "Brand", name: "KAPTAN" },
            ...((product.review_count ?? 0) > 0
              ? {
                  aggregateRating: {
                    "@type": "AggregateRating",
                    ratingValue: product.average_rating ?? 0,
                    reviewCount: product.review_count,
                  },
                }
              : {}),
            offers: {
              "@type": "Offer",
              url: `https://kaptangrp.com/products/${product.slug}`,
              priceCurrency: "EUR",
              price: finalPrice.toFixed(2),
              availability: outOfStock
                ? "https://schema.org/OutOfStock"
                : "https://schema.org/InStock",
            },
          }),
        }}
      />
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-gold/30 bg-black px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 shadow-2xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3">
          <div className="hidden min-w-0 flex-1 sm:block">
            <p className="truncate text-sm text-white">
              <CatalogText text={product.name} />
            </p>
            <Price amount={finalPrice} className="text-gold" />
          </div>
          {needsOption && !outOfStock && (
            <a
              href="#product-options"
              className="w-full text-center text-xs text-gold underline sm:w-auto"
            >
              {t("buyer.chooseFirst")}
            </a>
          )}
          <button
            onClick={handleAdd}
            disabled={cannotPurchase}
            className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full border border-gold px-3 text-sm font-semibold text-gold disabled:opacity-50 sm:flex-none sm:px-6"
          >
            <ShoppingBag size={16} />
            {t("products.addToCart")}
          </button>
          <button
            onClick={handleBuyNow}
            disabled={cannotPurchase}
            className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-gold px-3 text-sm font-semibold text-black disabled:opacity-50 sm:flex-none sm:px-8"
          >
            <CreditCard size={16} />
            {t("checkout.buyNow")}
          </button>
          {outOfStock && (
            <span className="w-full text-center text-xs text-red-400 sm:w-auto">
              {t("pdp.outOfStock")}
            </span>
          )}
        </div>
      </div>
    </PageLayout>
  );
}
