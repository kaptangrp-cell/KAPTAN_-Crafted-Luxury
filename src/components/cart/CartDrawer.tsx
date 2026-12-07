import { CatalogText } from "@/components/common/CatalogText";
import { Link } from "@tanstack/react-router";
import { X, Minus, Plus, Trash2, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { useUIStore } from "@/stores/uiStore";
import { useCartStore } from "@/stores/cartStore";
import { Price } from "@/components/common/Price";

export function CartDrawer() {
  const { t } = useTranslation();
  const { isCartOpen, closeCart } = useUIStore();
  const { items, removeItem, updateQuantity, subtotal, clearCart } = useCartStore();

  return (
    <Sheet open={isCartOpen} onOpenChange={closeCart}>
      <SheetContent className="flex h-[100dvh] w-full flex-col border-l border-gold/20 bg-[#0D0D0D] sm:max-w-md">
        <SheetHeader className="border-b border-gold/10 pb-4">
          <SheetTitle className="font-serif text-lg text-white">
            {t("cart.titleWithCount", { count: items.reduce((s, i) => s + i.quantity, 0) })}
          </SheetTitle>
          <SheetDescription className="sr-only">{t("cart.drawerDescription")}</SheetDescription>
        </SheetHeader>

        {items.length === 0 ? (
          <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-4 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full border border-gold/20">
              <span className="text-2xl text-gold">🛍</span>
            </div>
            <p className="text-white/70">{t("cart.empty")}</p>
            <button
              onClick={closeCart}
              className="border border-gold px-4 py-2 text-sm font-semibold text-gold transition-colors hover:bg-gold hover:text-black"
            >
              {t("cart.shopNow")}
            </button>
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-4">
              <div className="space-y-4">
                {items.map((item) => (
                  <div
                    key={item.id}
                    className="flex gap-3 rounded-sm border border-gold/10 bg-black/40 p-3"
                  >
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      className="h-16 w-16 sm:h-20 sm:w-20 flex-shrink-0 rounded-sm bg-[#1A1A1A] object-cover"
                    />
                    <div className="flex min-w-0 flex-1 flex-col justify-between">
                      <div>
                        <p className="font-serif text-sm font-medium text-white">
                          <CatalogText text={item.name} />
                        </p>
                        {item.variantLabel && (
                          <p className="text-xs text-gold-dark">
                            <CatalogText text={item.variantLabel} />
                          </p>
                        )}
                        <p className="mt-1 font-mono text-sm text-gold">
                          <Price amount={item.price} />
                        </p>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-1">
                        <div className="flex items-center gap-2 border border-gold/20">
                          <button
                            aria-label={t("cart.decreaseQuantity")}
                            onClick={() => updateQuantity(item.id, item.quantity - 1)}
                            className="flex h-11 w-10 items-center justify-center text-gold/80 hover:text-gold"
                          >
                            <Minus size={14} />
                          </button>
                          <span className="min-w-[1.5ch] text-center text-sm text-white">
                            {item.quantity}
                          </span>
                          <button
                            aria-label={t("cart.increaseQuantity")}
                            onClick={() => updateQuantity(item.id, item.quantity + 1)}
                            className="flex h-11 w-10 items-center justify-center text-gold/80 hover:text-gold"
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                        <button
                          onClick={() => removeItem(item.id)}
                          className="flex h-11 w-11 items-center justify-center text-white/60 transition-colors hover:text-red-400"
                          aria-label={t("cart.removeItem")}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="shrink-0 border-t border-gold/10 pt-4 pb-[env(safe-area-inset-bottom)]">
              <div className="mb-4 flex justify-between font-mono text-white">
                <span>{t("cart.subtotal")}</span>
                <span className="text-gold">
                  <Price amount={subtotal()} />
                </span>
              </div>
              <Link
                to="/checkout"
                onClick={closeCart}
                className="block w-full bg-gold py-3 text-center text-sm font-bold text-black transition-colors hover:bg-gold-vivid"
              >
                {t("cart.proceedToCheckout")}
              </Link>
              <button
                onClick={closeCart}
                className="mt-2 block w-full py-2 text-center text-xs text-gold/70 hover:text-gold"
              >
                {t("cart.continueShopping")}
              </button>

              <p className="mt-3 flex items-center justify-center gap-1.5 text-[11px] text-white/40">
                <Lock size={12} className="text-gold" />
                {t("cart.secureCheckoutBadge")}
              </p>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
