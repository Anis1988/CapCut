import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Crown,
  Eraser,
  FolderOpen,
  Gauge,
  Keyboard,
  Layers,
  Mic,
  Music,
  Palette,
  Repeat,
  Scissors,
  Search,
  Sliders,
  Sparkles,
  SplitSquareHorizontal,
  Subtitles,
  Wand2,
  X,
  ZoomIn,
} from 'lucide-react';

interface GuideModalProps {
  open: boolean;
  onClose: () => void;
}

type GuideCategory = 'all' | 'start' | 'cut' | 'fx' | 'audio' | 'export';

interface GuideItem {
  id: string;
  category: Exclude<GuideCategory, 'all'>;
  title: string;
  where: string;
  summary: string;
  tip?: string;
  icon: React.ReactNode;
}

const GUIDE_ITEMS: GuideItem[] = [
  {
    id: 'stitch',
    category: 'start',
    title: 'Multi-Clip Stitcher (Combine iPhone Clips)',
    where: 'Top Bar → Stitch (or drop 2+ videos at once)',
    summary:
      'Drag multiple short clips from your iPhone, arrange them in order, pick a smooth transition (Dissolve, Slide, Wipe, or Instant Cut), and merge them into one seamless high-quality timeline.',
    tip: 'Great for GRWM makeup steps or Day-in-the-Life nursing vlogs filmed in separate takes.',
    icon: <Layers className="w-4 h-4 text-cyan-400" />,
  },
  {
    id: 'before-after',
    category: 'fx',
    title: 'Before & After Wipe / Split Reveal',
    where: 'Top Bar → Before/After',
    summary:
      'Capture a bare-face Before frame and a finished-glam After frame right from your video (or upload 2 photos) to create an animated slider wipe, back-and-forth sweep, or side-by-side reveal clip.',
    tip: 'Saves straight to Movies → CapCut Studio so you can post it alone or stitch it as your intro hook.',
    icon: <SplitSquareHorizontal className="w-4 h-4 text-fuchsia-400" />,
  },
  {
    id: 'voiceover',
    category: 'audio',
    title: 'Built-In Voiceover Recorder',
    where: 'Right Panel → Audio → Voiceover Recorder',
    summary:
      'Record narration with your Mac microphone right while watching your video play. Automatically polishes your voice, lowers background music when you talk, and can generate Auto-Captions from your recording in one click.',
    tip: 'Keep "Mute speakers (no echo)" checked so the video sound doesn’t leak into your microphone.',
    icon: <Mic className="w-4 h-4 text-rose-400" />,
  },
  {
    id: 'styles',
    category: 'start',
    title: 'My Styles (One-Click Looks)',
    where: 'Top Bar → Styles',
    summary:
      'Applies your favorite video shape, captions, voice cleanup, and look in one click. Includes ready-made styles for Makeup Reels, True-Shade Close-Ups, Nursing Study Vlogs, and NCLEX Tips — plus you can save your own custom look.',
    tip: 'Applying a style keeps your uploaded music track untouched.',
    icon: <Palette className="w-4 h-4 text-fuchsia-400" />,
  },
  {
    id: 'max-quality',
    category: 'start',
    title: 'Max Quality (ON / OFF)',
    where: 'Top Bar → Max Quality',
    summary:
      'Turns on the sharpest picture, richest color, clearest voice, and most accurate captions in one click. Click it again anytime to turn it back off.',
    tip: 'Great to leave ON for final Makeup and Nursing videos — no watermarks and zero quality loss.',
    icon: <Crown className="w-4 h-4 text-amber-400" />,
  },
  {
    id: 'projects',
    category: 'start',
    title: 'Auto-Save & Recent Projects',
    where: 'Top Bar → Projects',
    summary:
      'Every cut, caption, voiceover, speed ramp, zoom cue, and setting saves automatically as you work. Open Projects anytime to jump back into an older video or clear old exported files to save Mac space.',
    icon: <FolderOpen className="w-4 h-4 text-cyan-400" />,
  },
  {
    id: 'speed-ramps',
    category: 'cut',
    title: 'Speed Ramps / Timelapse Sections',
    where: 'Right Panel → Adjust → Speed Ramps',
    summary:
      'Speed up only one part of your video (2x, 3x, 4x timelapse or 0.5x slow-mo) while keeping talking parts normal. You can mute the sped-up voice so background music keeps playing smoothly, and subtitles stay synced automatically.',
    tip: 'Highlight a blending or note-writing section on the timeline first, then click + 3x Blend or + 4x Timelapse.',
    icon: <Gauge className="w-4 h-4 text-amber-400" />,
  },
  {
    id: 'zoom-cues',
    category: 'fx',
    title: 'Click-to-Zoom Close-Ups (Eyes, Lips & Detail)',
    where: 'Right Panel → Adjust → Click-to-Zoom Close-Ups',
    summary:
      'Click Pick Focus Point on Video, then click right on your eye, lip, product, or notebook on the preview. The video smoothly glides into a sharp close-up and glides back out while keeping captions sharp on top.',
    tip: 'Use In / Out buttons to set exactly when the close-up starts and ends.',
    icon: <ZoomIn className="w-4 h-4 text-cyan-400" />,
  },
  {
    id: 'smart-cut',
    category: 'cut',
    title: 'Smart Cut (Remove "Um", Retakes & Pauses)',
    where: 'Right Panel → Cut',
    summary:
      'Reads your spoken words automatically and highlights filler words ("um", "uh", "hmm"), repeated sentences (retakes), and quiet pauses. Click Fillers, Retakes, or Silences once to cut them — click again to turn them back off.',
    tip: 'You can also click any single word in the transcript to remove or keep just that word.',
    icon: <Sparkles className="w-4 h-4 text-amber-400" />,
  },
  {
    id: 'timeline',
    category: 'cut',
    title: 'Timeline Splitting & Range Cutting',
    where: 'Bottom Timeline',
    summary:
      'Move the white playhead line and press Split (S) to slice a clip. Hold Shift + Drag across any section to highlight a range, then click Cut Range or Keep Only. Turn on Ripple View to preview the timeline with deleted sections collapsed.',
    icon: <Scissors className="w-4 h-4 text-cyan-400" />,
  },
  {
    id: 'loop',
    category: 'cut',
    title: 'Loop & A-B Range Loop',
    where: 'Under the Video Player',
    summary:
      'Click Loop: ON to repeat the whole video forever until you stop it. Click A-B Loop to repeat only one selected section — super helpful while checking makeup transitions or editing captions.',
    icon: <Repeat className="w-4 h-4 text-cyan-300" />,
  },
  {
    id: 'split',
    category: 'cut',
    title: 'Split Long Videos & Find Best Clips',
    where: 'Right Panel → Split',
    summary:
      'Turns a long 8-minute recording into shorter ready-to-post clips without cutting you off mid-sentence. You can also click Find Best Viral Clips to automatically spot the most engaging moments.',
    icon: <Scissors className="w-4 h-4 text-emerald-400" />,
  },
  {
    id: 'ai-fx',
    category: 'fx',
    title: 'AI Beauty, Background Blur & Live Visual FX',
    where: 'Right Panel → AI FX',
    summary:
      'Adds soft skin glow, subtle lip/blush/eye brightening, blurred DSLR-style backgrounds (Portrait Bokeh), sparkles, and real-time studio effects like Glow, Film Grain, Glitch, and Zoom Pulse. Use In/Out to apply an effect only during part of the video.',
    tip: 'Click Snapshot AI Makeup / BG to inspect AI Makeup or Background Blur before exporting.',
    icon: <Wand2 className="w-4 h-4 text-fuchsia-400" />,
  },
  {
    id: 'erase',
    category: 'fx',
    title: 'Magic Object Eraser',
    where: 'Right Panel → Erase',
    summary:
      'Remove clutter, cords, logos, or anything unwanted from the background. Click Start Drawing on Video, circle the object, and click Preview Erase Now. Use Clean-Plate when your phone is on a tripod for the cleanest, flicker-free result.',
    icon: <Eraser className="w-4 h-4 text-rose-400" />,
  },
  {
    id: 'adjust',
    category: 'fx',
    title: 'Reframe, Face Tracking & Color',
    where: 'Right Panel → Adjust',
    summary:
      'Switch between Vertical (9:16 for TikTok/Reels) and Widescreen (16:9 for YouTube). Click Run Smart Auto-Reframe Tracking so the camera automatically keeps your face centered even if you move. Also includes brightness, contrast, color looks, and iPhone HDR fix.',
    icon: <Sliders className="w-4 h-4 text-cyan-400" />,
  },
  {
    id: 'subtitles',
    category: 'audio',
    title: 'Auto-Subtitles (TikTok & Clean Box Captions)',
    where: 'Right Panel → Subs',
    summary:
      'Automatically creates word-synced captions from your speech. Pick Bold Pop, Karaoke, Classic Box (great for nursing terms), Minimal, or Neon Glow, change text colors/size, fix any misspelled medical or brand name, or download .SRT files.',
    icon: <Subtitles className="w-4 h-4 text-cyan-400" />,
  },
  {
    id: 'audio',
    category: 'audio',
    title: 'Clean Voice & Background Music',
    where: 'Right Panel → Audio',
    summary:
      'Removes room echo and fan noise, makes your voice sound like a podcast microphone (Broadcast Vocal Polish), and balances volume automatically. Upload any MP3/WAV music and turn on Auto-Duck so the music automatically gets quieter whenever you talk.',
    icon: <Music className="w-4 h-4 text-emerald-400" />,
  },
  {
    id: 'export',
    category: 'export',
    title: 'Export & Direct Save to Movies Folder',
    where: 'Top Bar → Export',
    summary:
      'Saves your finished video with zero watermarks straight into your Mac’s Movies → CapCut Studio folder automatically. When the render finishes, click Show in Finder to grab your video right away.',
    icon: <CheckCircle2 className="w-4 h-4 text-emerald-400" />,
  },
  {
    id: 'mac-apps',
    category: 'export',
    title: 'Mac Apps: Open, Update & Quit (No Coding)',
    where: 'Desktop & Applications Folder',
    summary:
      'Double-click CapCut Studio on your Desktop to open the editor. Double-click Update CapCut Studio in Applications whenever new features are added. Double-click Quit CapCut Studio when you are done editing to close the background engine and free Mac memory.',
    icon: <BookOpen className="w-4 h-4 text-amber-400" />,
  },
];

const CATEGORIES: Array<{ id: GuideCategory; label: string }> = [
  { id: 'all', label: 'All Features' },
  { id: 'start', label: 'Getting Started' },
  { id: 'cut', label: 'Editing, Speed & Cuts' },
  { id: 'fx', label: 'Before/After, Zoom & FX' },
  { id: 'audio', label: 'Voiceover, Captions & Audio' },
  { id: 'export', label: 'Export & Mac Apps' },
];

const SHORTCUTS: Array<{ keys: string; desc: string }> = [
  { keys: 'Space', desc: 'Play or Pause video' },
  { keys: 'S', desc: 'Split clip at the playhead' },
  { keys: '← / →', desc: 'Step 1 frame back or forward (Shift = 1 second)' },
  { keys: 'J / L', desc: 'Jump back or forward 5 seconds' },
  { keys: 'Shift + L', desc: 'Toggle Loop ON / OFF' },
  { keys: 'I / O', desc: 'Mark Start (In) and End (Out) of a section' },
  { keys: 'Delete', desc: 'Cut the selected section' },
  { keys: 'Cmd + Z', desc: 'Undo last change (Cmd + Shift + Z to Redo)' },
  { keys: 'Esc', desc: 'Exit Pick/Draw mode, clear selection & stop A-B Loop' },
];

export const GuideModal: React.FC<GuideModalProps> = ({ open, onClose }) => {
  const [category, setCategory] = useState<GuideCategory>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return GUIDE_ITEMS.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.where.toLowerCase().includes(q) ||
        (item.tip && item.tip.toLowerCase().includes(q))
      );
    });
  }, [category, query]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[88vh] rounded-2xl bg-studio-panel border border-studio-border shadow-2xl overflow-hidden flex flex-col">
        <div className="px-5 py-4 border-b border-studio-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-cyan-400/15 border border-cyan-400/35 flex items-center justify-center text-cyan-400">
              <BookOpen className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">CapCut Studio — Simple Feature Guide</h2>
              <p className="text-[11px] text-zinc-400">
                Everything this editor can do, explained in plain, everyday words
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

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="p-3.5 rounded-xl bg-gradient-to-r from-cyan-500/10 via-fuchsia-500/10 to-amber-500/10 border border-cyan-400/30">
            <div className="text-xs font-semibold text-white mb-2">
              Quick Start — Edit a Video in 3 Easy Steps
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
              <div className="p-2.5 rounded-lg bg-studio-bg/85 border border-studio-border">
                <div className="text-cyan-400 font-semibold mb-0.5">1. Drop or Stitch Clips</div>
                <p className="text-zinc-300 leading-relaxed">
                  Drop 1 video — or drop multiple iPhone clips to stitch them. Click <strong>Styles</strong> for a Makeup or Nursing look.
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-studio-bg/85 border border-studio-border">
                <div className="text-amber-300 font-semibold mb-0.5">2. Clean, Narrate &amp; Zoom</div>
                <p className="text-zinc-300 leading-relaxed">
                  Cut pauses in <strong>Cut</strong>, record voiceover in <strong>Audio</strong>, or add timelapse &amp; eye/lip zoom in <strong>Adjust</strong>.
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-studio-bg/85 border border-studio-border">
                <div className="text-emerald-300 font-semibold mb-0.5">3. Export to Movies</div>
                <p className="text-zinc-300 leading-relaxed">
                  Click <strong>Export</strong> in the top right. It saves straight to <strong>Movies → CapCut Studio</strong> with a Finder button.
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search features (e.g. voiceover, before, stitch, timelapse, zoom, makeup, captions)..."
                className="w-full bg-studio-bg border border-studio-border rounded-lg pl-8 pr-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setCategory(c.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition ${
                    category === c.id
                      ? 'bg-cyan-400/15 border-cyan-400 text-cyan-200'
                      : 'bg-studio-bg border-studio-border text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {filtered.map((item) => (
              <div
                key={item.id}
                className="p-3.5 rounded-xl bg-studio-bg border border-studio-border space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    {item.icon}
                    <span>{item.title}</span>
                  </div>
                </div>
                <div className="text-[10px] font-medium text-cyan-300/90">
                  Where to find it: {item.where}
                </div>
                <p className="text-[11px] text-zinc-300 leading-relaxed">{item.summary}</p>
                {item.tip && (
                  <div className="text-[10px] text-amber-200/90 bg-amber-500/10 border border-amber-500/25 rounded-md px-2 py-1 mt-1">
                    Tip: {item.tip}
                  </div>
                )}
              </div>
            ))}
          </div>

          {filtered.length === 0 && (
            <div className="py-8 text-center text-xs text-zinc-500">
              No features matched “{query}”. Try another word like “voiceover”, “before”, “stitch”, or “zoom”.
            </div>
          )}

          <div className="p-3.5 rounded-xl bg-studio-bg border border-studio-border space-y-2.5">
            <div className="text-xs font-semibold text-white flex items-center gap-1.5">
              <Keyboard className="w-4 h-4 text-cyan-400" />
              Handy Keyboard Shortcuts
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
              {SHORTCUTS.map((sc) => (
                <div
                  key={sc.keys}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-studio-panel border border-studio-border"
                >
                  <span className="text-zinc-300">{sc.desc}</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-studio-bg border border-zinc-700 text-[10px] font-mono text-cyan-300 shrink-0">
                    {sc.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-studio-border flex items-center justify-between text-[11px] text-zinc-400 shrink-0">
          <span>100% private &amp; local on your Mac — no subscriptions, no watermarks</span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold text-xs transition"
          >
            Got It
          </button>
        </div>
      </div>
    </div>
  );
};
