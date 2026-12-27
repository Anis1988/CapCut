import React, { useMemo, useState } from 'react';
import { Check, Film, LayoutGrid, Sparkles, Upload, X, Zap } from 'lucide-react';
import {
  CAPCUT_TOP_10_TEMPLATES,
  CapCutTemplate,
  TemplateCategory,
} from '../data/capcutTemplates';

interface CapCutTemplatesModalProps {
  open: boolean;
  hasProject: boolean;
  activeTemplateId: string | null;
  onClose: () => void;
  onApplyToCurrentVideo: (template: CapCutTemplate) => void;
  onUseWithSingleVideo: (template: CapCutTemplate) => void;
  onUseWithOneSecMontage: (template: CapCutTemplate) => void;
}

const CATEGORIES: Array<{ id: TemplateCategory; label: string }> = [
  { id: 'all', label: 'Top 10 All' },
  { id: 'product', label: 'Product / 1-Sec' },
  { id: 'viral', label: 'Viral & Beat Sync' },
  { id: 'beauty', label: 'Beauty & Glow' },
  { id: 'vlog', label: 'Vlog & Cinema' },
  { id: 'retro', label: 'Retro VHS' },
];

export const CapCutTemplatesModal: React.FC<CapCutTemplatesModalProps> = ({
  open,
  hasProject,
  activeTemplateId,
  onClose,
  onApplyToCurrentVideo,
  onUseWithSingleVideo,
  onUseWithOneSecMontage,
}) => {
  const [category, setCategory] = useState<TemplateCategory>('all');
  const [justAppliedId, setJustAppliedId] = useState<string | null>(null);

  const visible = useMemo(() => {
    if (category === 'all') return CAPCUT_TOP_10_TEMPLATES;
    return CAPCUT_TOP_10_TEMPLATES.filter((t) => t.category === category);
  }, [category]);

  if (!open) return null;

  const handleApply = (tpl: CapCutTemplate) => {
    onApplyToCurrentVideo(tpl);
    setJustAppliedId(tpl.id);
    window.setTimeout(() => {
      setJustAppliedId((curr) => (curr === tpl.id ? null : curr));
    }, 1500);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[90vh] rounded-2xl bg-studio-panel border border-studio-border shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-studio-border flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-400/20 to-fuchsia-500/25 border border-cyan-400/40 flex items-center justify-center text-cyan-300">
              <LayoutGrid className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                CapCut Templates — Top 10 Most Used
              </h2>
              <p className="text-[11px] text-zinc-400">
                1-click viral looks, color grades, FX, captions &amp; audio mastering — zero watermarks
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

        {/* Filter Bar */}
        <div className="px-5 py-2.5 border-b border-studio-border/80 bg-studio-bg/50 flex items-center gap-1.5 flex-wrap shrink-0">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              onClick={() => setCategory(c.id)}
              className={`px-3 py-1 rounded-full text-[11px] font-medium border transition ${
                category === c.id
                  ? 'bg-cyan-400/20 border-cyan-400 text-cyan-200'
                  : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {/* Template Grid */}
        <div className="flex-1 overflow-y-auto p-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {visible.map((tpl) => {
              const isApplied = justAppliedId === tpl.id;
              const isCurrent = activeTemplateId === tpl.id;
              return (
                <div
                  key={tpl.id}
                  className={`rounded-2xl bg-studio-bg border overflow-hidden flex flex-col transition ${
                    isCurrent
                      ? 'border-cyan-400 ring-1 ring-cyan-400/40'
                      : 'border-studio-border hover:border-zinc-600'
                  }`}
                >
                  {/* Visual Preview Banner */}
                  <div
                    className={`relative h-24 px-4 py-3 bg-gradient-to-br ${tpl.gradient} border-b border-studio-border/60 flex items-center justify-between gap-3`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-black/55 border border-white/15 text-[9px] font-mono font-bold text-white">
                          #{tpl.rank}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-black/45 text-[9px] font-semibold text-zinc-200">
                          {tpl.ratioLabel}
                        </span>
                        {tpl.recommendedMontageSec && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-400/90 text-zinc-950 text-[9px] font-bold flex items-center gap-0.5">
                            <Zap className="w-2.5 h-2.5 fill-current" />
                            {tpl.recommendedMontageSec}s Clips
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-bold text-white truncate">{tpl.name}</div>
                      <div className="text-[11px] text-zinc-200/85 truncate">{tpl.tagline}</div>
                    </div>

                    {/* Mini Frame Mockup */}
                    <div
                      className={`${
                        tpl.ratioLabel === '9:16' ? 'w-12 h-[74px]' : 'w-20 h-12'
                      } shrink-0 rounded-lg bg-black/75 border border-white/25 flex flex-col items-center justify-end p-1.5 shadow-lg`}
                    >
                      <span
                        style={{ color: tpl.accentHex }}
                        className="text-[7px] font-extrabold leading-tight text-center tracking-wide line-clamp-2"
                      >
                        {tpl.captionPreview}
                      </span>
                    </div>
                  </div>

                  {/* Body + Actions */}
                  <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                    <div className="space-y-2">
                      <p className="text-[11px] text-zinc-400 leading-relaxed">{tpl.description}</p>
                      <div className="flex flex-wrap gap-1">
                        {tpl.badges.map((b) => (
                          <span
                            key={b}
                            className="text-[10px] px-2 py-0.5 rounded-md bg-studio-panel border border-studio-border text-zinc-300"
                          >
                            {b}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      {hasProject ? (
                        <>
                          <button
                            onClick={() => handleApply(tpl)}
                            className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                              isApplied
                                ? 'bg-emerald-400 text-zinc-950'
                                : 'bg-cyan-400 hover:bg-cyan-300 text-zinc-950'
                            }`}
                          >
                            {isApplied ? (
                              <>
                                <Check className="w-3.5 h-3.5" /> Applied to Video!
                              </>
                            ) : (
                              <>
                                <Sparkles className="w-3.5 h-3.5" /> Apply to Current Video
                              </>
                            )}
                          </button>
                          {tpl.recommendedMontageSec && (
                            <button
                              onClick={() => onUseWithOneSecMontage(tpl)}
                              title="Open 1-Sec Product Montage with this template"
                              className="py-2 px-2.5 rounded-xl text-[11px] font-semibold bg-amber-400/15 hover:bg-amber-400/25 text-amber-200 border border-amber-400/40 flex items-center gap-1 transition shrink-0"
                            >
                              <Zap className="w-3 h-3" /> 1s Clips
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <button
                            onClick={() => onUseWithSingleVideo(tpl)}
                            className="flex-1 py-2 px-3 rounded-xl text-xs font-semibold bg-cyan-400 hover:bg-cyan-300 text-zinc-950 flex items-center justify-center gap-1.5 transition"
                          >
                            <Upload className="w-3.5 h-3.5" /> Pick Video &amp; Apply
                          </button>
                          <button
                            onClick={() => onUseWithOneSecMontage(tpl)}
                            className="py-2 px-3 rounded-xl text-xs font-semibold bg-amber-400/15 hover:bg-amber-400/25 text-amber-200 border border-amber-400/45 flex items-center justify-center gap-1 transition shrink-0"
                          >
                            <Film className="w-3.5 h-3.5" /> 1-Sec Clips
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-studio-border flex items-center justify-between text-[11px] text-zinc-400 shrink-0">
          <span>Templates apply live — tweak any color, FX, or caption afterward anytime</span>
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
