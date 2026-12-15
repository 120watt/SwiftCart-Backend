import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  BarChart3,
  Clock,
  CopyCheck,
  FileSearch,
  FlaskConical,
  Menu,
  Package,
  ShoppingCart,
  User,
  Zap,
  X,
} from "lucide-react";
import { useAuthSession } from "../lib/authStore";
import { useInspectedRequests } from "../lib/inspectorStore";
import { fetchSystemHealth } from "../lib/observabilityClient";
import { InspectorDrawer } from "./InspectorDrawer";
import { ServiceStateBadge } from "./StatusBadges";

export function AppShell() {
  const session = useAuthSession();
  const { pathname } = useLocation();
  const inspected = useInspectedRequests();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);

  const healthQuery = useQuery({
    queryKey: ["shell-health"],
    queryFn: fetchSystemHealth,
    refetchInterval: 15_000,
    staleTime: 10_000,
  });

  const health = healthQuery.data;
  const closeSidebar = () => setSidebarOpen(false);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSidebarOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sidebarOpen]);

  return (
    <div className="app-shell">
      {sidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={closeSidebar}
          aria-hidden="true"
        />
      )}

      <aside
        className={`sidebar ${sidebarOpen ? "open" : ""}`}
        aria-label="Application sidebar"
      >
        <div className="brand">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div className="brand-title">
              <Zap size={16} color="var(--accent)" />
              <span>SwiftCart</span>
            </div>
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={closeSidebar}
              aria-label="Close navigation"
            >
              <X size={15} />
            </button>
          </div>
          <div className="brand-sub">flash-sale demo &amp; console</div>
        </div>

        <nav className="stack" style={{ gap: 4 }} aria-label="Main navigation">
          <div className="nav-group">
            <div className="nav-group-label">Storefront</div>
            <NavLink
              to="/products"
              onClick={closeSidebar}
              className={({ isActive }) =>
                `nav-link ${isActive ? "active" : ""}`
              }
            >
              <Package size={15} /> Products
            </NavLink>
            <NavLink
              to="/cart"
              onClick={closeSidebar}
              className={({ isActive }) =>
                `nav-link ${isActive ? "active" : ""}`
              }
            >
              <ShoppingCart size={15} /> Cart
            </NavLink>
            <NavLink
              to="/orders"
              onClick={closeSidebar}
              className={({ isActive }) =>
                `nav-link ${isActive ? "active" : ""}`
              }
            >
              <Clock size={15} /> Orders
            </NavLink>
            <NavLink
              to="/account"
              onClick={closeSidebar}
              className={({ isActive }) =>
                `nav-link ${isActive ? "active" : ""}`
              }
            >
              <User size={15} /> Account
            </NavLink>
          </div>

          <div className="nav-group">
            <div className="nav-group-label">Flash Sale Lab</div>
            <NavLink
              to="/lab/concurrency"
              onClick={closeSidebar}
              className={({ isActive }) =>
                `nav-link ${isActive ? "active" : ""}`
              }
            >
              <FlaskConical size={15} /> Concurrency &amp; Oversell
            </NavLink>
            <NavLink
              to="/lab/idempotency"
              onClick={closeSidebar}
              className={({ isActive }) =>
                `nav-link ${isActive ? "active" : ""}`
              }
            >
              <CopyCheck size={15} /> Idempotency
            </NavLink>
            <NavLink
              to="/lab/lifecycle"
              onClick={closeSidebar}
              className={({ isActive }) =>
                `nav-link ${isActive ? "active" : ""}`
              }
            >
              <Activity size={15} /> Async &amp; Recovery
            </NavLink>
            <NavLink
              to="/lab/inspector"
              onClick={closeSidebar}
              className={({ isActive }) =>
                `nav-link ${isActive ? "active" : ""}`
              }
            >
              <FileSearch size={15} /> Request Inspector
            </NavLink>
          </div>

          <div className="nav-group">
            <div className="nav-group-label">Engineering Console</div>
            <NavLink
              to="/console/live"
              onClick={closeSidebar}
              className={({ isActive }) =>
                `nav-link ${isActive ? "active" : ""}`
              }
            >
              <Activity size={15} /> Live Health &amp; Metrics
            </NavLink>
            <NavLink
              to="/console/benchmarks"
              onClick={closeSidebar}
              className={({ isActive }) =>
                `nav-link ${isActive ? "active" : ""}`
              }
            >
              <BarChart3 size={15} /> Benchmark Explorer
            </NavLink>
          </div>
        </nav>

        <div className="sidebar-footer muted">
          <div className="mono" style={{ fontSize: 11 }}>
            API proxy → 127.0.0.1:3100
          </div>
          <div className="mono" style={{ fontSize: 11 }}>
            Prom proxy → 127.0.0.1:59090
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
            >
              <Menu size={16} />
            </button>
            <div className="row" style={{ gap: 8 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                API:
              </span>
              <ServiceStateBadge
                state={health?.apiHttp.state ?? "unknown"}
                label={
                  health?.apiHttp.state === "healthy"
                    ? "OK"
                    : health
                      ? "DOWN"
                      : "..."
                }
              />
              <span className="muted" style={{ fontSize: 12 }}>
                PG/Redis:
              </span>
              <ServiceStateBadge
                state={health?.apiReady.state ?? "unknown"}
                label={
                  health?.apiReady.state === "healthy"
                    ? "READY"
                    : health
                      ? "UNREADY"
                      : "..."
                }
              />
              <span className="muted" style={{ fontSize: 12 }}>
                Prom:
              </span>
              <ServiceStateBadge
                state={health?.prometheus.state ?? "unknown"}
                label={
                  health?.prometheus.state === "healthy"
                    ? "UP"
                    : health
                      ? "OFF"
                      : "..."
                }
              />
            </div>
          </div>

          <div className="topbar-right">
            {session ? (
              <Link to="/account" className="badge badge-ok" style={{ textDecoration: "none" }}>
                #{session.id} · {session.email} ({session.role})
              </Link>
            ) : (
              <Link to="/account" className="btn btn-sm">
                Sign In / Register
              </Link>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setInspectorOpen((v) => !v)}
            >
              <FileSearch size={14} /> Inspector ({inspected.length})
            </button>
          </div>
        </header>

        <main className="content">
          <Outlet key={pathname === "/account" ? "account" : session?.id ?? "guest"} />
        </main>
      </div>

      <InspectorDrawer
        open={inspectorOpen}
        onClose={() => setInspectorOpen(false)}
      />
    </div>
  );
}
