import { useEffect } from "react";
import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import ErrorBoundary from "./components/ErrorBoundary";
import Sidebar from "./components/Sidebar";
import Store from "./pages/Store";
import Library from "./pages/Library";
import Played from "./pages/Played";
import Downloads from "./pages/Downloads";
import Settings from "./pages/Settings";
import GameDetail from "./pages/GameDetail";
import { useCatalogEvents, useDownloadEvents } from "./lib/api";

export default function App() {
  useCatalogEvents();
  useDownloadEvents();
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (location.pathname !== "/") navigate("/");
        const focus = () => {
          const el = document.querySelector<HTMLInputElement>("#store-search");
          if (el) {
            el.focus();
            el.select();
            return true;
          }
          return false;
        };
        if (!focus()) setTimeout(focus, 50);
      } else if (e.key === "Escape") {
        const el = document.activeElement;
        if (el instanceof HTMLInputElement && el.id === "store-search") {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, "");
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, location.pathname]);
  return (
    <div className="flex h-full text-ink">
      <Sidebar />
      <main className="ml-64 flex-1 overflow-y-auto">
        <ErrorBoundary>
        <Routes>
          <Route path="/" element={<Store />} />
          <Route path="/game/:id" element={<GameDetail />} />
          <Route path="/library" element={<Library />} />
          <Route path="/played" element={<Played />} />
          <Route path="/downloads" element={<Downloads />} />
          <Route path="/settings" element={<Settings />} />
        </Routes>
        </ErrorBoundary>
      </main>
    </div>
  );
}
