import React, { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Loader2,
  Palette,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  BUILT_IN_STYLE_PRESETS,
  StylePreset,
  StylePresetCategory,
} from '../api/studioExtras';

interface StylePresetsModalProps {
  open: boolean;
  hasProject: boolean;
  customPresets: StylePreset[];
  savingPreset: boolean;
  onClose: () => void;
  onApplyPreset: (preset: StylePreset) => void;
  onSaveCurrentStyle: (payload: {
    name: string;
    description: string;
    category: StylePresetCategory;
  }) => Promise<void>;
  onDeletePreset: (presetId: string) => void;
}

type FilterTab = 'all' | 'makeup' | 'nursing' | 'saved';

export const StylePresetsModal: React.FC<StylePresetsModalProps> = ({
  open,
  hasProject,
  customPresets,
  savingPreset,
  onClose,
  onApplyPreset,
  onSaveCurrentStyle,
  onDeletePreset,
}) => {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newCategory, setNewCategory] = useState<StylePresetCategory>('makeup');
  const [justAppliedId, setJustAppliedId] = useState<string | null>(null);

  const allPresets = useMemo(
    () => [...customPresets, ...BUILT_IN_STYLE_PRESETS],
    [customPresets],
  );

  const visiblePresets = useMemo(() => {
    return allPresets.filter((p) => {
      if (filter === 'all') return true;
      if (filter === 'saved') return !p.builtIn;
      return p.category === filter;
    });
  }, [allPresets, filter]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || savingPreset) return;
    await onSaveCurrentStyle({
      name: newName.trim(),
      description:
        newDesc.trim() || 'Saved custom style (framing, captions, audio polish & effects)',
      category: newCategory,
    });
    setNewName('');
    setNewDesc('');
    setFilter('saved');
  };

  const handleApply = (preset: StylePreset) => {
    onApplyPreset(preset);
    setJustAppliedId(preset.id);
    window.setTimeout(() => {
      setJustAppliedId((curr) => (curr === preset.id ? null : curr));
    }, 1500);
  };

  const categoryBadgeStyle = (cat: StylePresetCategory) => {
    if (cat === 'makeup') return 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/35';
    if (cat === 'nursing') return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35';
    return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[88vh] rounded-2xl bg-studio-panel border border-studio-border shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-studio-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-fuchsia-500/15 border border-fuchsia-500/35 flex items-center justify-center text-fuchsia-300">
              <Palette className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">One-Click “My Styles” Presets</h2>
              <p className="text-[11px] text-zinc-400">
                Instantly apply your favorite captions, framing, voice polish, and look
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-studio-elevated"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Save Current Settings Form */}
          <form
            onSubmit={handleSave}
            className="p-3.5 rounded-xl bg-studio-bg border border-studio-border space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                <BookmarkPlus className="w-3.5 h-3.5 text-cyan-400" />
                Save Current Settings as a Reusable Style
              </div>
              {!hasProject && (
                <span className="text-[10px] text-zinc-500">Saves your active editor settings</span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Style name (e.g. Everyday Glam)..."
                className="sm:col-span-2 bg-studio-panel border border-studio-border rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500"
              />
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as StylePresetCategory)}
                className="bg-studio-panel border border-studio-border rounded-lg px-2 py-1.5 text-xs text-zinc-200"
              >
                <option value="makeup">Makeup</option>
                <option value="nursing">Nursing</option>
                <option value="custom">Custom</option>
              </select>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Short note (optional, e.g. Soft captions + warm ring light)..."
                className="flex-1 bg-studio-panel border border-studio-border rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-500"
              />
              <button
                type="submit"
                disabled={!newName.trim() || savingPreset}
                className="px-3.5 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 disabled:opacity-45 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 shrink-0 transition"
              >
                {savingPreset ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <BookmarkPlus className="w-3.5 h-3.5" />
                )}
                Save Style
              </button>
            </div>
          </form>

          {/* Filter Pills */}
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${allPresets.length})` },
                { id: 'makeup', label: 'Makeup' },
                { id: 'nursing', label: 'Nursing Study' },
                { id: 'saved', label: `My Saved (${customPresets.length})` },
              ] as Array<{ id: FilterTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition ${
                  filter === tab.id
                    ? 'bg-fuchsia-500/15 border-fuchsia-400 text-fuchsia-200'
                    : 'bg-studio-bg border-studio-border text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Preset Cards */}
          <div className="space-y-2.5">
            {visiblePresets.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-500 rounded-xl bg-studio-bg border border-studio-border">
                No saved styles in this category yet. Adjust your captions or look and save one above!
              </div>
            ) : (
              visiblePresets.map((preset) => {
                const applied = justAppliedId === preset.id;
                return (
                  <div
                    key={preset.id}
                    className="p-3.5 rounded-xl bg-studio-bg border border-studio-border hover:border-zinc-600 transition flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-white">{preset.name}</span>
                        <span
                          className={`text-[9px] uppercase px-1.5 py-0.5 rounded border font-semibold ${categoryBadgeStyle(
                            preset.category,
                          )}`}
                        >
                          {preset.category}
                        </span>
                        {!preset.builtIn && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            Saved by You
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-400 leading-relaxed">
                        {preset.description}
                      </p>
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {(preset.badges && preset.badges.length > 0
                          ? preset.badges
                          : [
                              preset.adjustments.aspect_ratio || 'original',
                              preset.subtitleStyle.preset ? `${preset.subtitleStyle.preset} captions` : null,
                              preset.audio.vocal_polish ? 'Vocal Polish' : null,
                              preset.showSafeZone ? 'Safe Zone ON' : null,
                            ].filter((x): x is string => Boolean(x))
                        ).map((badge, i) => (
                          <span
                            key={i}
                            className="text-[10px] px-1.5 py-0.5 rounded bg-studio-panel text-zinc-300 border border-studio-border"
                          >
                            {badge}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => handleApply(preset)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                          applied
                            ? 'bg-emerald-400 text-zinc-950'
                            : 'bg-fuchsia-400 hover:bg-fuchsia-300 text-zinc-950'
                        }`}
                      >
                        {applied ? (
                          <>
                            <Check className="w-3.5 h-3.5" /> Applied
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3.5 h-3.5" /> Apply Style
                          </>
                        )}
                      </button>
                      {!preset.builtIn && (
                        <button
                          onClick={() => onDeletePreset(preset.id)}
                          title="Delete saved style"
                          className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-studio-border flex items-center justify-between text-[11px] text-zinc-400 shrink-0">
          <span>Your custom styles are saved locally and stay ready for every new video</span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border border-studio-border text-xs font-medium"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
