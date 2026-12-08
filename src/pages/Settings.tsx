import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { formatBytes, formatRelativeTime } from "../lib/format";
import {
  Button,
  ChevronDown,
  Field,
  ICONS,
  Icon,
  PageTitle,
  Panel,
  ProgressBar,
  SectionTitle,
  StatTile,
  StatusPill,
  monoInputCls,
  selectCls,
} from "../components/ui";
import { useAppInfo, useCatalogStatus, useClearImageCache, useImageCacheInfo, useDbInfo, useEnrichNow, useEnrichStatus, useRetryEnrichment, useSaveSettings, useSettings } from "../lib/api";

const DEFAULTS: Record<string, string> = {
  server_base_url: "",
  catalog_root: "",
  download_dir: "",
  max_concurrent_files: "2",
  metadata_source: "steam",
  rawg_api_key: "",
  sync_interval_hours: "6",
  auto_library: "true",
};

function Stepper({
  label,
  value,
  min,
  max,
  suffix = "",
  onChange,
  down,
  up,
}: {
  label: string;
  value: string;
  min: number;
  max: number;
  suffix?: string;
  onChange: (v: string) => void;
  down: string;
  up: string;
}) {
  const n = Math.min(max, Math.max(min, Number(value) || min));
  const btn =
    "h-11 w-11 cursor-pointer border-0 bg-transparent text-xl text-muted transition hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <div role="group" aria-label={label} className="flex items-center overflow-hidden rounded-[10px] border border-line-strong/75 bg-field">
      <button type="button" aria-label={down} disabled={n <= min} onClick={() => onChange(String(n - 1))} className={btn}>
        −
      </button>
      <span className="font-display min-w-[44px] text-center text-lg font-extrabold text-neon-cyan">
        {n}
        {suffix}
      </span>
      <button type="button" aria-label={up} disabled={n >= max} onClick={() => onChange(String(n + 1))} className={btn}>
        +
      </button>
    </div>
  );
}

function CardTitle({ children, icon, tone }: { children: React.ReactNode; icon: string[]; tone: string }) {
  return (
    <SectionTitle size="md" icon={<Icon d={icon} size={20} stroke={1.8} className={tone} />}>
      {children}
    </SectionTitle>
  );
}

export default function Settings() {
  const settings = useSettings();
  const db = useDbInfo();
  const save = useSaveSettings();
  const enrich = useEnrichStatus();
  const enrichNow = useEnrichNow();
  const retry = useRetryEnrichment();
  const cache = useImageCacheInfo();
  const clearCache = useClearImageCache();
  const app = useAppInfo();
  const catalog = useCatalogStatus().data;
  const [form, setForm] = useState<Record<string, string>>(DEFAULTS);
  const [showKey, setShowKey] = useState(false);
  const [refetchSource, setRefetchSource] = useState<string | null>(null);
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
    const sourceChanged = "metadata_source" in changes;
    save.mutate(changes, {
      onSuccess: () => {
        setSaved(true);
        setRefetchSource(sourceChanged ? form.metadata_source : null);
      },
    });
  };

  const err = settings.error ?? save.error;
  const e = enrich.data;
  const matched = e ? e.matched + e.manual : 0;
  const stripes = e && e.total > 0
    ? [
        { pct: (matched / e.total) * 100, color: "#22e4ff" },
        { pct: (e.not_found / e.total) * 100, color: "#ffd166" },
        { pct: (e.error / e.total) * 100, color: "#ff2e9a" },
      ]
    : [];

  return (
    <div className="flex flex-col gap-[26px] px-10 pb-10 pt-[30px]">
      <PageTitle>Settings</PageTitle>
      {settings.isLoading && <p className="m-0 text-sm text-muted">Loading…</p>}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(380px,1fr))] items-start gap-5">
        <form onSubmit={onSave} id="settings-form" className="contents">
          <Panel className="flex flex-col gap-[18px]">
            <CardTitle icon={ICONS.server} tone="text-neon-cyan">Server</CardTitle>
            <Field label="Server base URL" htmlFor="url">
              <input id="url" className={monoInputCls} value={form.server_base_url} onChange={(ev) => set("server_base_url", ev.target.value)} placeholder="http://192.168.0.10:8080" />
            </Field>
            <Field label="Catalogue root path" htmlFor="root">
              <input id="root" className={monoInputCls} value={form.catalog_root} onChange={(ev) => set("catalog_root", ev.target.value)} placeholder="/games" />
            </Field>
          </Panel>

          <Panel className="flex flex-col gap-[18px]">
            <CardTitle icon={ICONS.download} tone="text-neon-pink">Downloads</CardTitle>
            <Field label="Download folder" htmlFor="dir">
              <div className="flex gap-2.5">
                <input id="dir" className={monoInputCls} value={form.download_dir} onChange={(ev) => set("download_dir", ev.target.value)} />
                <Button onClick={browse} className="shrink-0 !h-[46px]">Browse…</Button>
              </div>
              {browseError && <span className="text-xs text-pink-light">{browseError}</span>}
            </Field>
            <div className="flex items-center justify-between gap-4">
              <div>
                <div id="conc-l" className="text-sm font-semibold">Max concurrent files</div>
                <div className="mt-[3px] text-[13px] text-muted">Files downloaded at the same time</div>
              </div>
              <Stepper label="Max concurrent files" value={form.max_concurrent_files} min={1} max={8} onChange={(v) => set("max_concurrent_files", v)} down="Fewer" up="More" />
            </div>
          </Panel>

          <Panel tone="cyan" className="flex flex-col gap-[18px]">
            <div className="flex items-center gap-3">
              <CardTitle icon={ICONS.info} tone="text-neon-cyan">Game info</CardTitle>
              {e && (
                <span className="ml-auto">
                  <StatusPill tone={e.running ? "cyan" : !e.has_key ? "gold" : "muted"}>
                    {e.running ? "Running" : !e.has_key ? "Needs key" : "Idle"}
                  </StatusPill>
                </span>
              )}
            </div>
            <Field label="Game info source" htmlFor="src">
              <div className="relative">
                <select id="src" className={selectCls} value={form.metadata_source} onChange={(ev) => set("metadata_source", ev.target.value)}>
                  <option value="steam">Steam (no key needed)</option>
                  <option value="rawg">RAWG (needs API key)</option>
                </select>
                <ChevronDown className="right-3.5 top-4" />
              </div>
            </Field>
            {form.metadata_source === "rawg" && (
              <Field
                label="RAWG API key"
                htmlFor="rawgkey"
                help={<>Get a key at <a className="text-neon-cyan hover:underline" href="https://rawg.io/apidocs" target="_blank" rel="noreferrer">rawg.io/apidocs</a>.</>}
              >
                <div className="flex gap-2.5">
                  <input id="rawgkey" type={showKey ? "text" : "password"} className={monoInputCls} value={form.rawg_api_key} onChange={(ev) => set("rawg_api_key", ev.target.value)} autoComplete="off" />
                  <Button onClick={() => setShowKey((x) => !x)} className="shrink-0 !h-[46px]">
                    {showKey ? "Hide" : "Show"}
                  </Button>
                </div>
              </Field>
            )}
            {enrich.error && <p className="m-0 text-sm text-pink-light">{String(enrich.error)}</p>}
            {e && (
              <>
                {!e.has_key ? (
                  <p className="m-0 text-sm text-muted">
                    Add a free RAWG API key above to show descriptions, genres and screenshots.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-4 gap-2.5">
                      <StatTile small tone="cyan" label="matched" value={matched} />
                      <StatTile small tone="gold" label="not found" value={e.not_found} />
                      <StatTile small tone="violet" label="pending" value={e.pending} />
                      <StatTile small tone="pink" label="errors" value={e.error} />
                    </div>
                    <ProgressBar stripes={stripes} height={6} />
                  </>
                )}
                {e.last_error && <p className="m-0 break-words text-xs text-pink-light">{e.last_error}</p>}
                <div className="flex flex-wrap gap-2.5">
                  <Button variant="cyan" onClick={() => enrichNow.mutate()} disabled={!e.has_key || enrichNow.isPending}>
                    Fetch now
                  </Button>
                  <Button onClick={() => retry.mutate({ includeNotFound: true })} disabled={!e.has_key || retry.isPending}>
                    Retry not found
                  </Button>
                </div>
                {(enrichNow.error || retry.error) && (
                  <p className="m-0 text-xs text-pink-light">{String(enrichNow.error ?? retry.error)}</p>
                )}
              </>
            )}
            {refetchSource && (
              <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-line-strong/75 bg-field p-3 text-sm">
                <span className="text-soft">
                  Re-fetch info for all games from {refetchSource === "rawg" ? "RAWG" : "Steam"}?
                </span>
                <Button
                  variant="primary"
                  disabled={retry.isPending}
                  onClick={() =>
                    retry.mutate({ includeNotFound: true, all: true }, { onSuccess: () => setRefetchSource(null) })
                  }
                >
                  Re-fetch
                </Button>
                <Button onClick={() => setRefetchSource(null)}>Not now</Button>
              </div>
            )}
          </Panel>

          <Panel className="flex flex-col gap-[18px]">
            <CardTitle icon={ICONS.folder} tone="text-neon-cyan">Library</CardTitle>
            <label className="flex cursor-pointer items-center justify-between gap-4">
              <span>
                <span className="block text-sm font-semibold">Add downloaded games to Library automatically</span>
                <span className="mt-[3px] block text-[13px] text-muted">When a download completes</span>
              </span>
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 cursor-pointer"
                checked={form.auto_library !== "false"}
                onChange={(ev) => set("auto_library", ev.target.checked ? "true" : "false")}
              />
            </label>
          </Panel>

          <Panel className="flex flex-col gap-[18px]">
            <CardTitle icon={ICONS.refresh} tone="text-neon-purple">Catalogue sync</CardTitle>
            <div className="flex items-center justify-between gap-4">
              <div>
                <div id="sync-l" className="text-sm font-semibold">Sync interval</div>
                <div className="mt-[3px] text-[13px] text-muted">
                  {catalog?.last_sync_at != null ? `Last synced ${formatRelativeTime(catalog.last_sync_at)}` : "Hours between automatic syncs"}
                </div>
              </div>
              <Stepper label="Sync interval (hours)" value={form.sync_interval_hours} min={1} max={168} suffix=" h" onChange={(v) => set("sync_interval_hours", v)} down="Shorter" up="Longer" />
            </div>
          </Panel>

          <div className="col-span-full flex flex-wrap items-center gap-3 pt-1.5">
            <Button type="submit" variant="primary" size="lg" disabled={save.isPending} className="!min-h-[50px] !px-[34px] !text-base">
              {save.isPending ? "Saving…" : "Save settings"}
            </Button>
            <Button size="lg" onClick={() => { setSaved(false); setForm({ ...DEFAULTS, ...(settings.data ?? {}) }); }}>
              Discard changes
            </Button>
            {saved && <span className="text-sm font-semibold text-mint">Saved</span>}
            {err && <span className="text-sm text-pink-light">{String(err)}</span>}
          </div>
        </form>

        <Panel className="flex flex-col gap-3 text-sm">
          <CardTitle icon={ICONS.server} tone="text-neon-cyan">Database</CardTitle>
          {db.isLoading && <p className="m-0 text-muted">Loading…</p>}
          {db.error && <p className="m-0 text-pink-light">{String(db.error)}</p>}
          {db.data && (
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-[18px] gap-y-3">
              <dt className="text-muted">Path</dt><dd className="m-0 break-all font-mono text-[13px]">{db.data.path}</dd>
              <dt className="text-muted">Schema version</dt><dd className="m-0">{db.data.schema_version}</dd>
            </dl>
          )}
        </Panel>

        <Panel className="flex flex-col gap-3 text-sm">
          <CardTitle icon={ICONS.folder} tone="text-neon-pink">Storage</CardTitle>
          <p className="m-0 text-muted">
            Image cache: <strong className="font-semibold text-ink">{cache.data ? `${formatBytes(cache.data.bytes)} (${cache.data.files} files)` : "…"}</strong>
          </p>
          <div>
            <Button onClick={() => clearCache.mutate()} disabled={clearCache.isPending}>
              Clear image cache
            </Button>
          </div>
          {(clearCache.error || cache.error) && (
            <p className="m-0 text-xs text-pink-light">{String(clearCache.error ?? cache.error)}</p>
          )}
        </Panel>

        <Panel className="flex flex-col gap-3 text-sm">
          <CardTitle icon={ICONS.info} tone="text-neon-purple">About</CardTitle>
          <p className="m-0 text-muted">
            IXgame browses your ISP's local game server and downloads files for you to install yourself.
          </p>
          {app.data && (
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-[18px] gap-y-3">
              <dt className="text-muted">Version</dt><dd className="m-0">{app.data.version}</dd>
              <dt className="text-muted">Data folder</dt><dd className="m-0 break-all font-mono text-[13px]">{app.data.data_dir}</dd>
            </dl>
          )}
          <p className="m-0 text-xs text-faint">Game info and images are provided by Steam and RAWG.</p>
        </Panel>
      </div>
    </div>
  );
}
