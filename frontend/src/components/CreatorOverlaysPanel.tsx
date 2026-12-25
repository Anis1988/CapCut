import React, { useRef, useState } from 'react';
import {
  Image as ImageIcon,
  Loader2,
  Pipette,
  Play,
  Plus,
  RotateCcw,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_WHITE_BALANCE,
  PipLayout,
  PipOverlayItem,
  ProductTagOverlay,
  ProductTagPosition,
  ProductTagTheme,
  WhiteBalanceSettings,
} from '../api/studioExtras';
import { TimeRange } from '../types/editor';
import { formatTime } from '../utils/time';

interface CreatorOverlaysPanelProps {
  duration: number;
  currentTime: number;
  selectedRange: TimeRange | null;
  whiteBalance: WhiteBalanceSettings;
  wbPickMode: boolean;
  productTags: ProductTagOverlay[];
  pipOverlays: PipOverlayItem[];
  uploadingPip: boolean;
  onChangeWhiteBalance: (wb: WhiteBalanceSettings) => void;
  onToggleWbPickMode: (enabled: boolean) => void;
  onAddProductTag: (tag: Omit<ProductTagOverlay, 'id'>) => void;
  onUpdateProductTag: (id: string, patch: Partial<ProductTagOverlay>) => void;
  onDeleteProductTag: (id: string) => void;
  onUploadPipImage: (file: File) => Promise<void>;
  onUpdatePipOverlay: (id: string, patch: Partial<PipOverlayItem>) => void;
  onDeletePipOverlay: (id: string) => void;
  onSeek: (time: number) => void;
}

const TAG_THEMES: Array<{ id: ProductTagTheme; label: string }> = [
  { id: 'glass', label: 'Glass' },
  { id: 'rose', label: 'Rose' },
  { id: 'cream', label: 'Cream' },
  { id: 'dark', label: 'Dark' },
];

const TAG_POSITIONS: Array<{ id: ProductTagPosition; label: string }> = [
  { id: 'top-left', label: 'Top L' },
  { id: 'top-right', label: 'Top R' },
  { id: 'bottom-left', label: 'Bot L' },
  { id: 'bottom-right', label: 'Bot R' },
];

const PIP_LAYOUTS: Array<{ id: PipLayout; label: string }> = [
  { id: 'card-tr', label: 'Card Top-R' },
  { id: 'card-tl', label: 'Card Top-L' },
  { id: 'card-br', label: 'Card Bot-R' },
  { id: 'card-bl', label: 'Card Bot-L' },
  { id: 'split-top', label: 'Split Top' },
  { id: 'split-bottom', label: 'Split Bot' },
];

export const CreatorOverlaysPanel: React.FC<CreatorOverlaysPanelProps> = ({
  duration,
  currentTime,
  selectedRange,
  whiteBalance,
  wbPickMode,
  productTags,
  pipOverlays,
  uploadingPip,
  onChangeWhiteBalance,
  onToggleWbPickMode,
  onAddProductTag,
  onUpdateProductTag,
  onDeleteProductTag,
  onUploadPipImage,
  onUpdatePipOverlay,
  onDeletePipOverlay,
  onSeek,
}) => {
  const pipInputRef = useRef<HTMLInputElement>(null);

  const [brand, setBrand] = useState('');
  const [product, setProduct] = useState('');
  const [shade, setShade] = useState('');
  const [tagTheme, setTagTheme] = useState<ProductTagTheme>('rose');
  const [tagPos, setTagPos] = useState<ProductTagPosition>('top-left');

  const wbActive = Math.abs(whiteBalance.temperature) > 0.005 || Math.abs(whiteBalance.tint) > 0.005;

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!brand.trim() && !product.trim() && !shade.trim()) return;
    const start = selectedRange ? Number(selectedRange.start.toFixed(2)) : Number(currentTime.toFixed(2));
    const end = selectedRange
      ? Number(selectedRange.end.toFixed(2))
      : Number(Math.min(duration, start + 4.0).toFixed(2));
    onAddProductTag({
      brand: brand.trim(),
      product: product.trim() || brand.trim(),
      shade: shade.trim(),
      start,
      end: end > start + 0.1 ? end : Math.min(duration, start + 3.0),
      position: tagPos,
      theme: tagTheme,
      enabled: true,
    });
    setBrand('');
    setProduct('');
    setShade('');
  };

  return (
    <div className="space-y-4">
      {/* 1. True-Color White Balance (Temp & Tint + Neutral Dropper) */}
      <div className="p-3 rounded-xl bg-studio-bg border border-amber-500/30 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-amber-200 flex items-center gap-1.5">
            <Pipette className="w-3.5 h-3.5 text-amber-400" />
            True-Color White Balance
          </div>
          {wbActive && (
            <button
              onClick={() => onChangeWhiteBalance(DEFAULT_WHITE_BALANCE)}
              className="text-[10px] text-zinc-400 hover:text-zinc-200 flex items-center gap-0.5"
            >
              <RotateCcw className="w-3 h-3" /> Reset
            </button>
          )}
        </div>

        <p className="text-[10px] text-zinc-400 leading-relaxed">
          Fix yellow bathroom lights or green ring-light casts so foundation and eyeshadow shades stay 100% true to life.
        </p>

        <button
          onClick={() => onToggleWbPickMode(!wbPickMode)}
          className={`w-full py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
            wbPickMode
              ? 'bg-amber-400 text-zinc-950 shadow'
              : 'bg-amber-400/15 hover:bg-amber-400/25 text-amber-200 border border-amber-400/40'
          }`}
        >
          <Pipette className="w-3.5 h-3.5" />
          {wbPickMode ? 'Click a White Wall / Paper on Video...' : '1-Click Neutral Daylight Dropper'}
        </button>

        <div className="space-y-2 text-[11px]">
          <div>
            <div className="flex justify-between text-zinc-400 mb-0.5">
              <span>Temperature (Cool ↔ Warm)</span>
              <span className="font-mono text-zinc-200">
                {whiteBalance.temperature > 0 ? '+' : ''}
                {Math.round(whiteBalance.temperature * 100)}
              </span>
            </div>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.02}
              value={whiteBalance.temperature}
              onChange={(e) =>
                onChangeWhiteBalance({ ...whiteBalance, temperature: parseFloat(e.target.value) })
              }
              className="w-full h-1.5"
            />
          </div>

          <div>
            <div className="flex justify-between text-zinc-400 mb-0.5">
              <span>Tint (Green ↔ Magenta)</span>
              <span className="font-mono text-zinc-200">
                {whiteBalance.tint > 0 ? '+' : ''}
                {Math.round(whiteBalance.tint * 100)}
              </span>
            </div>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.02}
              value={whiteBalance.tint}
              onChange={(e) =>
                onChangeWhiteBalance({ ...whiteBalance, tint: parseFloat(e.target.value) })
              }
              className="w-full h-1.5"
            />
          </div>
        </div>
      </div>

      {/* 2. Floating Product & Shade Callout Tags (Makeup) */}
      <div className="p-3 rounded-xl bg-studio-bg border border-fuchsia-500/30 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-fuchsia-200 flex items-center gap-1.5">
            <Tag className="w-3.5 h-3.5 text-fuchsia-400" />
            Product &amp; Shade Callouts ({productTags.length})
          </div>
          <span className="text-[10px] text-zinc-400">Safe-zone placed</span>
        </div>

        <form onSubmit={handleAddTag} className="space-y-2 text-[11px]">
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="text"
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              placeholder="Brand (e.g. Fenty)"
              className="bg-studio-panel border border-studio-border rounded-lg px-2 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500"
            />
            <input
              type="text"
              value={shade}
              onChange={(e) => setShade(e.target.value)}
              placeholder="Shade (e.g. 240 / Pillow Talk)"
              className="bg-studio-panel border border-studio-border rounded-lg px-2 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500"
            />
          </div>
          <input
            type="text"
            value={product}
            onChange={(e) => setProduct(e.target.value)}
            placeholder="Product name (e.g. Pro Filt'r Soft Matte Foundation)"
            className="w-full bg-studio-panel border border-studio-border rounded-lg px-2 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500"
          />

          <div className="grid grid-cols-2 gap-1.5">
            <div className="grid grid-cols-4 gap-0.5">
              {TAG_THEMES.map((t) => (
                <button
                  type="button"
                  key={t.id}
                  onClick={() => setTagTheme(t.id)}
                  className={`py-1 rounded text-[9px] font-medium border ${
                    tagTheme === t.id
                      ? 'bg-fuchsia-500/20 border-fuchsia-400 text-fuchsia-200'
                      : 'bg-studio-panel border-studio-border text-zinc-400'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-4 gap-0.5">
              {TAG_POSITIONS.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  onClick={() => setTagPos(p.id)}
                  className={`py-1 rounded text-[9px] font-medium border ${
                    tagPos === p.id
                      ? 'bg-cyan-400/20 border-cyan-400 text-cyan-200'
                      : 'bg-studio-panel border-studio-border text-zinc-400'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={!brand.trim() && !product.trim() && !shade.trim()}
            className="w-full py-1.5 rounded-lg bg-fuchsia-400 hover:bg-fuchsia-300 disabled:opacity-40 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-1 transition"
          >
            <Plus className="w-3.5 h-3.5" /> Add Product Tag at {formatTime(currentTime)}
          </button>
        </form>

        {productTags.length > 0 && (
          <div className="space-y-1.5 pt-1 max-h-48 overflow-y-auto pr-1">
            {productTags.map((tag) => (
              <div
                key={tag.id}
                className="p-2 rounded-lg bg-studio-panel border border-studio-border space-y-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <label className="flex items-center gap-1.5 font-semibold text-zinc-100 cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      checked={tag.enabled}
                      onChange={(e) => onUpdateProductTag(tag.id, { enabled: e.target.checked })}
                      className="accent-fuchsia-400"
                    />
                    <span className="truncate">
                      {tag.brand ? `${tag.brand} · ` : ''}
                      {tag.product}
                      {tag.shade ? ` (${tag.shade})` : ''}
                    </span>
                  </label>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => onSeek(tag.start)}
                      className="p-1 rounded text-cyan-400 hover:bg-studio-bg"
                    >
                      <Play className="w-3 h-3 fill-current" />
                    </button>
                    <button
                      onClick={() => onDeleteProductTag(tag.id)}
                      className="p-1 rounded text-zinc-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between text-[10px] text-zinc-400">
                  <span className="font-mono">
                    {formatTime(tag.start, true)} → {formatTime(tag.end, true)}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() =>
                        onUpdateProductTag(tag.id, {
                          start: Number(Math.min(currentTime, Math.max(0, tag.end - 0.1)).toFixed(2)),
                        })
                      }
                      className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border hover:border-fuchsia-400"
                    >
                      In
                    </button>
                    <button
                      onClick={() =>
                        onUpdateProductTag(tag.id, {
                          end: Number(Math.max(currentTime, Math.min(duration, tag.start + 0.1)).toFixed(2)),
                        })
                      }
                      className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border hover:border-fuchsia-400"
                    >
                      Out
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. Picture-in-Picture (PiP) Study Screenshots & Diagrams (Nursing) */}
      <div className="p-3 rounded-xl bg-studio-bg border border-emerald-500/30 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-emerald-200 flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
            PiP Screenshots &amp; Notes ({pipOverlays.length})
          </div>
          <span className="text-[10px] text-zinc-400">Card or Split</span>
        </div>

        <p className="text-[10px] text-zinc-400 leading-relaxed">
          Drop an NCLEX question, pharmacology chart, anatomy diagram, or GoodNotes screenshot as a floating card or top/bottom split-screen.
        </p>

        <input
          ref={pipInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onUploadPipImage(f);
            e.target.value = '';
          }}
        />

        <button
          onClick={() => pipInputRef.current?.click()}
          disabled={uploadingPip}
          className="w-full py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 text-emerald-200 border border-emerald-400/40 font-semibold text-xs flex items-center justify-center gap-1.5 transition"
        >
          {uploadingPip ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Uploading Screenshot...
            </>
          ) : (
            <>
              <Upload className="w-3.5 h-3.5" /> Add Screenshot / Diagram at {formatTime(currentTime)}
            </>
          )}
        </button>

        {pipOverlays.length > 0 && (
          <div className="space-y-2 pt-1 max-h-56 overflow-y-auto pr-1">
            {pipOverlays.map((pip) => (
              <div
                key={pip.id}
                className="p-2 rounded-lg bg-studio-panel border border-studio-border space-y-2 text-[11px]"
              >
                <div className="flex items-center gap-2">
                  <img
                    src={pip.url}
                    alt={pip.label}
                    className="w-9 h-9 rounded object-cover border border-studio-border shrink-0 bg-black"
                  />
                  <div className="min-w-0 flex-1">
                    <label className="flex items-center gap-1.5 font-semibold text-zinc-100 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pip.enabled}
                        onChange={(e) => onUpdatePipOverlay(pip.id, { enabled: e.target.checked })}
                        className="accent-emerald-400"
                      />
                      <span className="truncate">{pip.label}</span>
                    </label>
                    <div className="text-[10px] font-mono text-zinc-400">
                      {formatTime(pip.start, true)} → {formatTime(pip.end, true)}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      onClick={() => onSeek(pip.start)}
                      className="p-1 rounded text-cyan-400 hover:bg-studio-bg"
                    >
                      <Play className="w-3 h-3 fill-current" />
                    </button>
                    <button
                      onClick={() => onDeletePipOverlay(pip.id)}
                      className="p-1 rounded text-zinc-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1">
                  {PIP_LAYOUTS.map((l) => (
                    <button
                      key={l.id}
                      onClick={() => onUpdatePipOverlay(pip.id, { layout: l.id })}
                      className={`py-1 rounded text-[9px] font-medium border ${
                        pip.layout === l.id
                          ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                          : 'bg-studio-bg border-studio-border text-zinc-400'
                      }`}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>

                {!pip.layout.startsWith('split-') && (
                  <div>
                    <div className="flex justify-between text-[10px] text-zinc-400 mb-0.5">
                      <span>Card Size</span>
                      <span className="font-mono text-zinc-200">{Math.round(pip.scale * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={0.62}
                      step={0.02}
                      value={pip.scale}
                      onChange={(e) =>
                        onUpdatePipOverlay(pip.id, { scale: parseFloat(e.target.value) })
                      }
                      className="w-full h-1.5"
                    />
                  </div>
                )}

                <div className="flex items-center justify-between text-[10px]">
                  <label className="flex items-center gap-1 text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pip.rounded}
                      onChange={(e) => onUpdatePipOverlay(pip.id, { rounded: e.target.checked })}
                      className="accent-emerald-400"
                    />
                    Rounded card
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() =>
                        onUpdatePipOverlay(pip.id, {
                          start: Number(Math.min(currentTime, Math.max(0, pip.end - 0.1)).toFixed(2)),
                        })
                      }
                      className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border hover:border-emerald-400 text-zinc-300"
                    >
                      In
                    </button>
                    <button
                      onClick={() =>
                        onUpdatePipOverlay(pip.id, {
                          end: Number(Math.max(currentTime, Math.min(duration, pip.start + 0.1)).toFixed(2)),
                        })
                      }
                      className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border hover:border-emerald-400 text-zinc-300"
                    >
                      Out
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
