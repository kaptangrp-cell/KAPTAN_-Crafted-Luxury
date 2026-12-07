import { Header } from "./Header";
import { Footer } from "./Footer";
import { CartDrawer } from "@/components/cart/CartDrawer";

export function PageLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="storefront flex min-h-screen min-w-0 flex-col bg-background">
      <Header />
      <main className="min-w-0 flex-1">{children}</main>
      <Footer />
      <CartDrawer />
    </div>
  );
}
