import React, { useEffect, useState } from 'react';
import {
  BookA,
  Check,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { SubtitleCue, WordToken } from '../types/editor';

interface DictionaryModalProps {
  open: boolean;
  hasCaptions: boolean;
  words: WordToken[];
  subtitles: SubtitleCue[];
  onClose: () => void;
  onApplyCorrected: (words: WordToken[], subtitles: SubtitleCue[], count: number) => void;
}

export const DictionaryModal: React.FC<DictionaryModalProps> = ({
  open,
  hasCaptions,
  words,
  subtitles,
  onClose,
  onApplyCorrected,
}) => {
  const [terms, setTerms] = useState<string[]>([]);
  const [makeupPack, setMakeupPack] = useState<string[]>([]);
  const [nursingPack, setNursingPack] = useState<string[]>([]);
  const [newTerm, setNewTerm] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setStatusMsg(null);
    fetch('/api/dictionary')
      .then((r) => r.json())
      .then((data) => {
        setTerms(Array.isArray(data.terms) ? data.terms : []);
        setMakeupPack(Array.isArray(data.makeup_pack) ? data.makeup_pack : []);
        setNursingPack(Array.isArray(data.nursing_pack) ? data.nursing_pack : []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  const persistTerms = async (next: string[], msg?: string) => {
    setSaving(true);
    try {
      const res = await fetch('/api/dictionary', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ terms: next }),
      });
      if (res.ok) {
        const data = await res.json();
        setTerms(Array.isArray(data.terms) ? data.terms : next);
        if (msg) setStatusMsg(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAddTerm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newTerm.trim();
    if (!cleaned) return;
    const incoming = cleaned
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const merged = [...terms];
    for (const item of incoming) {
      if (!merged.some((t) => t.toLowerCase() === item.toLowerCase())) {
        merged.push(item);
      }
    }
    setNewTerm('');
    await persistTerms(merged, `Added ${incoming.length} term(s)`);
  };

  const handleLoadPack = async (pack: string[], label: string) => {
    const merged = [...terms];
    let added = 0;
    for (const item of pack) {
      if (!merged.some((t) => t.toLowerCase() === item.toLowerCase())) {
        merged.push(item);
        added++;
      }
    }
    await persistTerms(merged, added > 0 ? `Loaded ${added} ${label} terms` : `${label} pack already loaded`);
  };

  const handleRemoveTerm = async (term: string) => {
    await persistTerms(terms.filter((t) => t !== term));
  };

  const handleApplyNow = async () => {
    if (!hasCaptions || terms.length === 0 || applying) return;
    setApplying(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/dictionary/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ words, subtitles, terms }),
      });
      if (res.ok) {
        const data = await res.json();
        onApplyCorrected(data.words, data.subtitles, data.corrections || 0);
        setStatusMsg(
          data.corrections > 0
            ? `Fixed ${data.corrections} spelling/capitalization match(es) in your current captions!`
            : 'Captions already match your saved dictionary.',
        );
      }
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl max-h-[86vh] rounded-2xl bg-studio-panel border border-studio-border shadow-2xl overflow-hidden flex flex-col">
        <div className="px-5 py-4 border-b border-studio-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-300">
              <BookA className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Makeup &amp; Nursing Spell-Boost Dictionary</h2>
              <p className="text-[11px] text-zinc-400">
                Auto-corrects brand names &amp; medical drug terms on every transcription and voiceover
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
          {/* One-Click Starter Packs */}
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => handleLoadPack(makeupPack, 'Makeup')}
              disabled={saving || makeupPack.length === 0}
              className="p-2.5 rounded-xl bg-fuchsia-500/15 hover:bg-fuchsia-500/25 border border-fuchsia-400/40 text-left transition"
            >
              <div className="text-xs font-semibold text-fuchsia-200">+ Load Makeup Brands Pack</div>
              <div className="text-[10px] text-zinc-400 mt-0.5">
                Fenty, Charlotte Tilbury, NARS, Rare Beauty, Pillow Talk...
              </div>
            </button>
            <button
              onClick={() => handleLoadPack(nursingPack, 'Nursing')}
              disabled={saving || nursingPack.length === 0}
              className="p-2.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-left transition"
            >
              <div className="text-xs font-semibold text-cyan-200">+ Load Nursing / NCLEX Pack</div>
              <div className="text-[10px] text-zinc-400 mt-0.5">
                NCLEX, SBAR, SpO2, metoprolol, furosemide, pathophysiology...
              </div>
            </button>
          </div>

          {/* Add Custom Word Form */}
          <form onSubmit={handleAddTerm} className="flex gap-2">
            <input
              type="text"
              value={newTerm}
              onChange={(e) => setNewTerm(e.target.value)}
              placeholder="Add custom words (comma-separated, e.g. Kosas, lisinopril, ATI)..."
              className="flex-1 bg-studio-bg border border-studio-border rounded-lg px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500"
            />
            <button
              type="submit"
              disabled={!newTerm.trim() || saving}
              className="px-3.5 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 text-zinc-950 font-semibold text-xs flex items-center gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </form>

          {statusMsg && (
            <div className="px-3 py-2 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-200 flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {/* Saved Terms Chips */}
          <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-zinc-200">Saved Vocabulary ({terms.length})</span>
              {terms.length > 0 && (
                <button
                  onClick={() => persistTerms([], 'Cleared custom dictionary')}
                  className="text-[10px] text-zinc-500 hover:text-rose-400 flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" /> Clear All
                </button>
              )}
            </div>

            {loading ? (
              <div className="py-6 flex justify-center">
                <Loader2 className="w-5 h-5 text-cyan-400 animate-spin" />
              </div>
            ) : terms.length === 0 ? (
              <div className="py-6 text-center text-[11px] text-zinc-500">
                No custom words yet. Click a starter pack above or type any brand / nursing term.
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-52 overflow-y-auto pr-1">
                {terms.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-studio-panel border border-studio-border text-[11px] text-zinc-200"
                  >
                    {t}
                    <button
                      onClick={() => handleRemoveTerm(t)}
                      className="text-zinc-500 hover:text-rose-400"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-studio-border flex items-center justify-between gap-2 shrink-0">
          <button
            onClick={handleApplyNow}
            disabled={!hasCaptions || terms.length === 0 || applying}
            className="px-3.5 py-1.5 rounded-lg bg-cyan-400/15 hover:bg-cyan-400/25 disabled:opacity-40 text-cyan-200 border border-cyan-400/45 text-xs font-semibold flex items-center gap-1.5 transition"
          >
            {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            Fix Current Captions Now
          </button>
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
