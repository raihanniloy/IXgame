import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useDbInfo, useSaveSettings, useSettings } from "../lib/api";

const DEFAULTS: Record<string, string> = {
  server_base_url: "",
  catalog_root: "",
  download_dir: "",
  max_concurrent_files: "2",
  rawg_api_key: "",
  sync_interval_hours: "6",
};

const inputCls =
  "w-full rounded-md border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent";

function Field({ label, children, help }: { label: string; children: React.ReactNode; help?: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-zinc-300">{label}</span>
      {children}
      {help && <span className="mt-1 block text-xs text-zinc-500">{help}</span>}
    </label>
  );
}

export default function Settings() {
  const settings = useSettings();
  const db = useDbInfo();
  const save = useSaveSettings();
  const [form, setForm] = useState<Record<string, string>>(DEFAULTS);
  const [showKey, setShowKey] = useState(false);
  const [saved, setSaved] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);

  useEffect(() => {
    if (settings.data) setForm({ ...DEFAULTS, ...settings.data });
  }, [settings.data]);

  const set = (k: string, v: string) => {
    setSaved(false);
    setForm((f) => ({ ...f, [k]: v }));
  };

  const browse = async () => {
    setBrowseError(null);
    try {
      const dir = await open({ directory: true });
      if (typeof dir === "string") set("download_dir", dir);
    } catch (e) {
      setBrowseError(String(e));
    }
  };

  const onSave = (e: React.FormEvent) => {
    e.preventDefault();
    const base = { ...DEFAULTS, ...(settings.data ?? {}) };
    const changes: Record<string, string> = {};
    for (const k of Object.keys(DEFAULTS)) if (form[k] !== base[k]) changes[k] = form[k];
    setSaved(false);
    save.mutate(changes, { onSuccess: () => setSaved(true) });
  };

  const err = settings.error ?? save.error;

  return (
    <div className="max-w-2xl p-8">
      <h1 className="text-2xl font-semibold">Settings</h1>
      {settings.isLoading && <p className="mt-4 text-sm text-zinc-500">Loading…</p>}
      <form onSubmit={onSave} className="mt-6 space-y-5">
        <Field label="Server base URL">
          <input className={inputCls} value={form.server_base_url} onChange={(e) => set("server_base_url", e.target.value)} placeholder="http://192.168.0.10:8080" />
        </Field>
        <Field label="Catalogue root path">
          <input className={inputCls} value={form.catalog_root} onChange={(e) => set("catalog_root", e.target.value)} placeholder="/games" />
        </Field>
        <Field label="Download folder">
          <div className="flex gap-2">
            <input className={inputCls} value={form.download_dir} onChange={(e) => set("download_dir", e.target.value)} />
            <button type="button" onClick={browse} className="shrink-0 rounded-md border border-line bg-panel px-4 py-2 text-sm hover:bg-white/10">
              Browse…
            </button>
          </div>
          {browseError && <span className="mt-1 block text-xs text-red-400">{browseError}</span>}
        </Field>
        <Field label="Max concurrent files">
          <input type="number" min={1} max={8} className={inputCls} value={form.max_concurrent_files} onChange={(e) => set("max_concurrent_files", e.target.value)} />
        </Field>
        <Field
          label="RAWG API key"
          help={<>Get a key at <a className="text-accent hover:underline" href="https://rawg.io/apidocs" target="_blank" rel="noreferrer">rawg.io/apidocs</a>.</>}
        >
          <div className="flex gap-2">
            <input type={showKey ? "text" : "password"} className={inputCls} value={form.rawg_api_key} onChange={(e) => set("rawg_api_key", e.target.value)} autoComplete="off" />
            <button type="button" onClick={() => setShowKey((s) => !s)} className="shrink-0 rounded-md border border-line bg-panel px-4 py-2 text-sm hover:bg-white/10">
              {showKey ? "Hide" : "Show"}
            </button>
          </div>
        </Field>
        <Field label="Sync interval (hours)">
          <input type="number" min={1} className={inputCls} value={form.sync_interval_hours} onChange={(e) => set("sync_interval_hours", e.target.value)} />
        </Field>

        <div className="flex items-center gap-4">
          <button type="submit" disabled={save.isPending} className="rounded-md bg-accent px-5 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50">
            {save.isPending ? "Saving…" : "Save"}
          </button>
          {saved && <span className="text-sm text-green-400">Saved</span>}
          {err && <span className="text-sm text-red-400">{String(err)}</span>}
        </div>
      </form>

      <section className="mt-10 rounded-md border border-line bg-panel p-4 text-sm">
        <h2 className="mb-2 font-medium text-zinc-300">Database</h2>
        {db.isLoading && <p className="text-zinc-500">Loading…</p>}
        {db.error && <p className="text-red-400">{String(db.error)}</p>}
        {db.data && (
          <dl className="space-y-1 text-zinc-400">
            <div><dt className="inline text-zinc-500">Path: </dt><dd className="inline break-all">{db.data.path}</dd></div>
            <div><dt className="inline text-zinc-500">Schema version: </dt><dd className="inline">{db.data.schema_version}</dd></div>
          </dl>
        )}
      </section>
    </div>
  );
}
