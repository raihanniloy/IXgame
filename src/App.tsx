import { Route, Routes } from "react-router-dom";
import Sidebar from "./components/Sidebar";
import Store from "./pages/Store";
import Downloads from "./pages/Downloads";
import Settings from "./pages/Settings";
import GameDetail from "./pages/GameDetail";
import { useCatalogEvents, useDownloadEvents } from "./lib/api";

export default function App() {
  useCatalogEvents();
  useDownloadEvents();
  return (
    <div className="flex h-full bg-app text-zinc-200">
      <Sidebar />
      <main className="ml-56 flex-1 overflow-y-auto">
        <Routes>
          <Route path="/" element={<Store />} />
          <Route path="/game/:id" element={<GameDetail />} />
          <Route path="/downloads" element={<Downloads />} />
          <Route path="/settings" element={<Settings />} />
        </Routes>
      </main>
    </div>
  );
}
