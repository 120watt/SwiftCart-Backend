import { useEffect, useRef } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { useAuthSession } from "./lib/authStore";
import { AccountPage } from "./pages/AccountPage";
import { CartPage } from "./pages/CartPage";
import { ConsoleBenchmarksPage } from "./pages/ConsoleBenchmarksPage";
import { ConsoleLivePage } from "./pages/ConsoleLivePage";
import { LabConcurrencyPage } from "./pages/LabConcurrencyPage";
import { LabIdempotencyPage } from "./pages/LabIdempotencyPage";
import { LabInspectorPage } from "./pages/LabInspectorPage";
import { LabLifecyclePage } from "./pages/LabLifecyclePage";
import { OrdersPage } from "./pages/OrdersPage";
import { ProductDetailPage } from "./pages/ProductDetailPage";
import { ProductsPage } from "./pages/ProductsPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});

function SessionCacheGuard() {
  const session = useAuthSession();
  const prevUserId = useRef<number | null>(session?.id ?? null);

  useEffect(() => {
    const nextUserId = session?.id ?? null;
    if (prevUserId.current !== nextUserId) {
      prevUserId.current = nextUserId;
      queryClient.removeQueries({ queryKey: ["cart"] });
      queryClient.removeQueries({ queryKey: ["orders"] });
      queryClient.removeQueries({ queryKey: ["order"] });
    }
  }, [session?.id]);

  return null;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionCacheGuard />
      <BrowserRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<Navigate to="/products" replace />} />
            <Route path="/products" element={<ProductsPage />} />
            <Route path="/products/:id" element={<ProductDetailPage />} />
            <Route path="/cart" element={<CartPage />} />
            <Route path="/orders" element={<OrdersPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="/lab" element={<Navigate to="/lab/concurrency" replace />} />
            <Route path="/lab/concurrency" element={<LabConcurrencyPage />} />
            <Route path="/lab/idempotency" element={<LabIdempotencyPage />} />
            <Route path="/lab/lifecycle" element={<LabLifecyclePage />} />
            <Route path="/lab/inspector" element={<LabInspectorPage />} />
            <Route path="/console" element={<Navigate to="/console/live" replace />} />
            <Route path="/console/live" element={<ConsoleLivePage />} />
            <Route path="/console/benchmarks" element={<ConsoleBenchmarksPage />} />
            <Route path="*" element={<Navigate to="/products" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
