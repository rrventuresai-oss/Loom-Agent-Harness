import { AnimatePresence, motion, useScroll, useSpring } from 'motion/react';
import {
  ArrowRight, Bot, Brain, CalendarClock, Check, ChevronDown, FolderSync, GitBranch,
  KeyRound, Layers, Lock, Send, Terminal, Wrench, X, Zap,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { SITE } from './config';

const reveal = {
  initial: { opacity: 0, y: 28 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: '-80px' },
  transition: { duration: 0.7, ease: [0.22, 1, 0.36, 1] as const },
};

function useCheckout() {
  const [toast, setToast] = useState(false);
  const go = () => {
    if (SITE.checkoutUrl) {
      window.location.href = SITE.checkoutUrl;
      return;
    }
    setToast(true);
    setTimeout(() => setToast(false), 3500);
  };
  return { go, toast };
}

export function Nav() {
  const { go, toast } = useCheckout();
  return (
    <>
      <header className="fixed inset-x-0 top-0 z-50 border-b border-white/5 bg-[#05060f]/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
          <a href="/" className="flex items-center gap-2 text-white">
            <LoomMark className="h-7 w-7" />
            <span className="font-display text-lg font-bold tracking-tight">{SITE.name}</span>
          </a>
          <nav className="hidden items-center gap-8 text-sm text-slate-400 md:flex">
            <a href="/#features" className="transition hover:text-white">Features</a>
            <a href="/#compare" className="transition hover:text-white">Why Loom</a>
            <a href="/#pricing" className="transition hover:text-white">Pricing</a>
            <a href="/#faq" className="transition hover:text-white">FAQ</a>
          </nav>
          <div className="flex items-center gap-3">
            <a href={SITE.appPath} className="hidden text-sm text-slate-300 transition hover:text-white sm:block">Sign in</a>
            <button onClick={go} className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-slate-900 transition hover:bg-indigo-100">
              Get started
            </button>
          </div>
        </div>
      </header>
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
            className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-full border border-indigo-400/30 bg-slate-900 px-5 py-3 text-sm text-white shadow-2xl"
          >
            Checkout opens soon — we are putting the finishing touches on billing.
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function LoomMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} fill="none">
      <defs>
        <linearGradient id="lm" x1="0" y1="0" x2="32" y2="32">
          <stop stopColor="#818cf8" /><stop offset="1" stopColor="#e879f9" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="url(#lm)" />
      <path d="M8 9c6 0 6 14 16 14M8 16c6 0 6 7 16 7M8 23c6 0 6-14 16-14" stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity=".9" />
    </svg>
  );
}

/** Animated woven threads behind the hero. */
function Threads() {
  const lines = Array.from({ length: 14 });
  return (
    <svg className="absolute inset-0 h-full w-full opacity-60" viewBox="0 0 1200 700" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id="tg" x1="0" x2="1">
          <stop offset="0" stopColor="#6366f1" stopOpacity="0" />
          <stop offset=".5" stopColor="#a78bfa" />
          <stop offset="1" stopColor="#f0abfc" stopOpacity="0" />
        </linearGradient>
      </defs>
      {lines.map((_, i) => {
        const y = 60 + i * 44;
        const a = i % 2 ? 90 : -90;
        return (
          <motion.path
            key={i}
            d={`M-50 ${y} C 250 ${y + a}, 450 ${y - a}, 650 ${y} S 1050 ${y + a}, 1250 ${y}`}
            stroke="url(#tg)" strokeWidth="1.2" fill="none"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 1, d: [
              `M-50 ${y} C 250 ${y + a}, 450 ${y - a}, 650 ${y} S 1050 ${y + a}, 1250 ${y}`,
              `M-50 ${y} C 250 ${y - a}, 450 ${y + a}, 650 ${y} S 1050 ${y - a}, 1250 ${y}`,
              `M-50 ${y} C 250 ${y + a}, 450 ${y - a}, 650 ${y} S 1050 ${y + a}, 1250 ${y}`,
            ] }}
            transition={{
              pathLength: { duration: 2.2, delay: i * 0.08 },
              opacity: { duration: 1, delay: i * 0.08 },
              d: { duration: 14 + i, repeat: Infinity, ease: 'easeInOut' },
            }}
          />
        );
      })}
    </svg>
  );
}

const LINES: { t: string; c: string }[] = [
  { t: '$ loom run "Every weekday 8am: summarise my inbox + open PRs, send to Telegram"', c: 'text-slate-200' },
  { t: '› planner   scheduling task  cron(0 8 * * 1-5)', c: 'text-indigo-300' },
  { t: '› email     read 23 unread, grouped into 4 threads', c: 'text-slate-400' },
  { t: '› github    3 PRs awaiting your review', c: 'text-slate-400' },
  { t: '› memory    recalled: "prefers bullet summaries, no fluff"', c: 'text-fuchsia-300' },
  { t: '› skill forge  saved new skill "morning-brief" for reuse', c: 'text-emerald-300' },
  { t: '✓ delivered to Telegram in 6.2s — next run tomorrow 08:00', c: 'text-emerald-400' },
];

function TerminalDemo() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setN((v) => (v >= LINES.length + 3 ? 0 : v + 1)), 1100);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0b0d1c]/90 shadow-[0_0_80px_-20px_rgba(129,140,248,.5)] backdrop-blur">
      <div className="flex items-center gap-2 border-b border-white/5 px-4 py-3">
        <span className="h-3 w-3 rounded-full bg-rose-500/80" /><span className="h-3 w-3 rounded-full bg-amber-400/80" /><span className="h-3 w-3 rounded-full bg-emerald-500/80" />
        <span className="ml-3 font-mono text-xs text-slate-500">loom — agent console</span>
      </div>
      <div className="min-h-[270px] space-y-2 p-5 font-mono text-[13px] leading-relaxed">
        {LINES.slice(0, n).map((l, i) => (
          <motion.div key={i} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} className={l.c}>{l.t}</motion.div>
        ))}
        <span className="inline-block h-4 w-2 animate-pulse bg-indigo-400 align-middle" />
      </div>
    </div>
  );
}

function Hero() {
  const { go } = useCheckout();
  return (
    <section className="relative overflow-hidden pb-24 pt-36">
      <motion.div className="absolute -left-40 top-0 h-[520px] w-[520px] rounded-full bg-indigo-600/30 blur-[120px]" animate={{ x: [0, 80, 0], y: [0, 40, 0] }} transition={{ duration: 16, repeat: Infinity }} />
      <motion.div className="absolute -right-40 top-20 h-[480px] w-[480px] rounded-full bg-fuchsia-600/25 blur-[120px]" animate={{ x: [0, -70, 0], y: [0, 60, 0] }} transition={{ duration: 19, repeat: Infinity }} />
      <Threads />
      <div className="relative mx-auto grid max-w-6xl items-center gap-14 px-6 lg:grid-cols-2">
        <div>
          <motion.div {...reveal} className="inline-flex items-center gap-2 rounded-full border border-indigo-400/30 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-200">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" /> Private instance per customer · always on
          </motion.div>
          <motion.h1 {...reveal} transition={{ ...reveal.transition, delay: 0.1 }} className="mt-6 text-5xl font-bold leading-[1.05] tracking-tight text-white sm:text-6xl">
            Your own AI agent workspace,{' '}
            <span className="bg-gradient-to-r from-indigo-300 via-violet-300 to-fuchsia-300 bg-clip-text text-transparent">woven around you.</span>
          </motion.h1>
          <motion.p {...reveal} transition={{ ...reveal.transition, delay: 0.2 }} className="mt-6 max-w-xl text-lg leading-relaxed text-slate-400">
            Loom is a hosted agent harness with persistent memory, a skill forge that teaches itself,
            scheduled tasks, Telegram control and an encrypted connector vault. Any model, one dedicated
            instance, running 24/7 — no servers to babysit.
          </motion.p>
          <motion.div {...reveal} transition={{ ...reveal.transition, delay: 0.3 }} className="mt-9 flex flex-wrap items-center gap-4">
            <button onClick={go} className="group inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-indigo-500 to-fuchsia-500 px-7 py-3.5 font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:shadow-indigo-500/50">
              Start for ${SITE.price}/{SITE.priceInterval}
              <ArrowRight className="h-4 w-4 transition group-hover:translate-x-1" />
            </button>
            <a href="#features" className="rounded-full border border-white/15 px-6 py-3.5 font-medium text-slate-200 transition hover:bg-white/5">See what it does</a>
          </motion.div>
          <motion.p {...reveal} transition={{ ...reveal.transition, delay: 0.4 }} className="mt-5 text-sm text-slate-500">Cancel anytime · Bring your own model keys · Your data stays yours</motion.p>
        </div>
        <motion.div initial={{ opacity: 0, y: 40, rotateX: 12 }} animate={{ opacity: 1, y: 0, rotateX: 0 }} transition={{ duration: 1, delay: 0.3 }}>
          <motion.div animate={{ y: [0, -10, 0] }} transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}>
            <TerminalDemo />
          </motion.div>
        </motion.div>
      </div>
    </section>
  );
}

function Marquee() {
  const items = ['Gemini', 'OpenAI', 'Anthropic', 'DeepSeek', 'Groq', 'xAI', 'OpenRouter', 'Custom endpoints', 'Telegram', 'Google Drive', 'GitHub', 'Slack', 'Notion', 'Linear', 'Email (IMAP/SMTP)'];
  const row = [...items, ...items];
  return (
    <div className="border-y border-white/5 bg-white/[0.02] py-5">
      <p className="mb-3 text-center text-xs uppercase tracking-[0.25em] text-slate-500">Works with the models and tools you already use</p>
      <div className="overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_15%,#000_85%,transparent)]">
        <motion.div className="flex w-max gap-12 whitespace-nowrap text-lg font-semibold text-slate-400" animate={{ x: ['0%', '-50%'] }} transition={{ duration: 40, repeat: Infinity, ease: 'linear' }}>
          {row.map((t, i) => <span key={i}>{t}</span>)}
        </motion.div>
      </div>
    </div>
  );
}

const FEATURES = [
  { icon: Layers, title: 'Every model, one harness', body: 'Switch between Gemini, OpenAI, Anthropic, DeepSeek, Groq, xAI, OpenRouter or any custom endpoint per agent. No lock-in, no rewrites.' },
  { icon: Brain, title: 'Persistent memory bank', body: 'Agents remember your preferences, projects and decisions across every conversation and recall them when they matter.' },
  { icon: Wrench, title: 'Self-improving Skill Forge', body: 'When an agent solves something new, it can forge the steps into a reusable skill — so the second time is instant.' },
  { icon: CalendarClock, title: 'Scheduled tasks, 24/7', body: 'Cron-style automations run on your instance while you sleep, then report back where you already are.' },
  { icon: Send, title: 'Control it from Telegram', body: 'Chat with your agents from your phone through a secure Telegram bridge. Webhook or long-polling, resumes automatically after restarts.' },
  { icon: KeyRound, title: 'Encrypted connector vault', body: 'API keys and tokens are encrypted with AES-256-GCM, bound to your account, and never shown to the model.' },
  { icon: GitBranch, title: 'Multi-step workflows', body: 'Chain agents and tools into repeatable workflows, with run history you can inspect line by line.' },
  { icon: FolderSync, title: 'Google Drive storage', body: 'Give each agent a workspace folder in your own Drive. Your files, in your account, always exportable.' },
  { icon: Bot, title: 'Specialist agents', body: 'Create focused agents with their own instructions, model, skills and tools, then run them side by side.' },
];

function Features() {
  return (
    <section id="features" className="relative mx-auto max-w-6xl px-6 py-28">
      <motion.div {...reveal} className="mx-auto max-w-2xl text-center">
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-indigo-300">Features</p>
        <h2 className="mt-3 text-4xl font-bold tracking-tight text-white sm:text-5xl">Everything an agent needs to actually get work done</h2>
        <p className="mt-4 text-slate-400">Not a chat box. A full operating environment for agents that remember, learn and act on a schedule.</p>
      </motion.div>
      <div className="mt-16 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((f, i) => (
          <motion.div
            key={f.title} {...reveal} transition={{ ...reveal.transition, delay: (i % 3) * 0.1 }}
            whileHover={{ y: -6 }}
            className="group relative overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03] p-6 transition-colors hover:border-indigo-400/40"
          >
            <div className="absolute -right-10 -top-10 h-32 w-32 rounded-full bg-indigo-500/0 blur-3xl transition group-hover:bg-indigo-500/30" />
            <div className="relative flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500/30 to-fuchsia-500/30 text-indigo-200">
              <f.icon className="h-5 w-5" />
            </div>
            <h3 className="relative mt-5 text-lg font-semibold text-white">{f.title}</h3>
            <p className="relative mt-2 text-sm leading-relaxed text-slate-400">{f.body}</p>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

function How() {
  const steps = [
    { n: '01', t: 'Subscribe', d: 'Pick the plan and sign up with your email.' },
    { n: '02', t: 'We spin up your instance', d: 'A private, isolated Loom deployment locked to your email.' },
    { n: '03', t: 'Connect your models & tools', d: 'Add keys to the vault and link Telegram, Drive and more.' },
    { n: '04', t: 'Let agents run', d: 'Delegate once. They remember, learn and repeat on schedule.' },
  ];
  return (
    <section className="border-y border-white/5 bg-white/[0.02] py-24">
      <div className="mx-auto max-w-6xl px-6">
        <motion.h2 {...reveal} className="text-center text-4xl font-bold tracking-tight text-white">Live in minutes, not weekends</motion.h2>
        <div className="relative mt-14 grid gap-8 md:grid-cols-4">
          <motion.div className="absolute left-0 right-0 top-6 hidden h-px origin-left bg-gradient-to-r from-indigo-500 via-fuchsia-500 to-transparent md:block" initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ duration: 1.4 }} />
          {steps.map((s, i) => (
            <motion.div key={s.n} {...reveal} transition={{ ...reveal.transition, delay: i * 0.15 }} className="relative">
              <div className="relative z-10 flex h-12 w-12 items-center justify-center rounded-full border border-indigo-400/40 bg-[#0b0d1c] font-mono text-sm font-semibold text-indigo-200">{s.n}</div>
              <h3 className="mt-5 font-semibold text-white">{s.t}</h3>
              <p className="mt-1 text-sm text-slate-400">{s.d}</p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}

type Cell = boolean | string;
const ROWS: [string, Cell, Cell, Cell][] = [
  ['Runs 24/7 without your laptop', true, false, 'You maintain it'],
  ['Any model provider, per agent', true, false, true],
  ['Persistent cross-session memory', true, 'Limited', 'Build it yourself'],
  ['Self-improving skill library', true, false, 'Build it yourself'],
  ['Scheduled tasks that survive restarts', true, false, 'Build it yourself'],
  ['Telegram control from your phone', true, false, 'Build it yourself'],
  ['Encrypted credential vault', true, false, 'Build it yourself'],
  ['Private instance, locked to your email', true, false, 'You secure it'],
  ['Setup time', 'Minutes', 'Instant', 'Days'],
];

function CellView({ v, hero }: { v: Cell; hero?: boolean }) {
  if (v === true) return <Check className={`mx-auto h-5 w-5 ${hero ? 'text-emerald-400' : 'text-slate-500'}`} />;
  if (v === false) return <X className="mx-auto h-5 w-5 text-slate-700" />;
  return <span className={hero ? 'font-semibold text-white' : 'text-slate-500'}>{v}</span>;
}

function Compare() {
  return (
    <section id="compare" className="mx-auto max-w-5xl px-6 py-28">
      <motion.div {...reveal} className="mx-auto max-w-2xl text-center">
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-fuchsia-300">Why Loom</p>
        <h2 className="mt-3 text-4xl font-bold tracking-tight text-white sm:text-5xl">The harness without the homework</h2>
        <p className="mt-4 text-slate-400">Chat apps forget you. DIY agent frameworks hand you a weekend of plumbing. Loom is the finished, hosted version.</p>
      </motion.div>
      <motion.div {...reveal} className="mt-14 overflow-x-auto rounded-2xl border border-white/10 bg-white/[0.03]">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="border-b border-white/10 text-slate-400">
              <th className="p-4 font-medium" />
              <th className="bg-indigo-500/10 p-4 text-center font-bold text-white">Loom</th>
              <th className="p-4 text-center font-medium">Typical chat apps</th>
              <th className="p-4 text-center font-medium">DIY open-source frameworks</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r, i) => (
              <tr key={r[0]} className="border-b border-white/5 last:border-0">
                <td className="p-4 text-slate-300">{r[0]}</td>
                <td className="bg-indigo-500/10 p-4 text-center"><CellView v={r[1]} hero /></td>
                <td className="p-4 text-center"><CellView v={r[2]} /></td>
                <td className="p-4 text-center"><CellView v={r[3]} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </motion.div>
    </section>
  );
}

function Security() {
  const items = [
    { icon: Lock, t: 'Isolated by design', d: 'Your own instance, gated to your email on every request. Nobody shares your runtime.' },
    { icon: KeyRound, t: 'Per-customer encryption', d: 'Vault secrets use AES-256-GCM with a key unique to your deployment.' },
    { icon: Zap, t: 'Resilient', d: 'Telegram bridges and schedules recover automatically from encrypted state after any restart.' },
  ];
  return (
    <section className="mx-auto max-w-6xl px-6 pb-28">
      <div className="grid gap-5 md:grid-cols-3">
        {items.map((it, i) => (
          <motion.div key={it.t} {...reveal} transition={{ ...reveal.transition, delay: i * 0.12 }} className="rounded-2xl border border-white/10 bg-gradient-to-b from-white/[0.05] to-transparent p-6">
            <it.icon className="h-6 w-6 text-emerald-300" />
            <h3 className="mt-4 font-semibold text-white">{it.t}</h3>
            <p className="mt-1 text-sm text-slate-400">{it.d}</p>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

function Pricing() {
  const { go } = useCheckout();
  const included = [
    'Dedicated private Loom instance, always on',
    'Unlimited agents, skills, memories and workflows',
    'Scheduled tasks and Telegram bridge',
    'Encrypted connector vault',
    'Google Drive workspace storage',
    'Every supported model provider (bring your own keys)',
    'Email support',
  ];
  return (
    <section id="pricing" className="relative overflow-hidden border-t border-white/5 py-28">
      <motion.div className="absolute left-1/2 top-1/2 h-[500px] w-[700px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-indigo-600/20 blur-[130px]" animate={{ scale: [1, 1.15, 1] }} transition={{ duration: 10, repeat: Infinity }} />
      <div className="relative mx-auto max-w-5xl px-6">
        <motion.div {...reveal} className="text-center">
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-indigo-300">Pricing</p>
          <h2 className="mt-3 text-4xl font-bold tracking-tight text-white sm:text-5xl">One plan. Everything included.</h2>
        </motion.div>
        <motion.div {...reveal} className="mx-auto mt-14 max-w-md rounded-3xl bg-gradient-to-b from-indigo-400/60 via-fuchsia-400/30 to-transparent p-px">
          <div className="rounded-3xl bg-[#0a0c1b] p-8">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-white">Loom Pro</h3>
              <span className="rounded-full bg-emerald-400/10 px-3 py-1 text-xs font-medium text-emerald-300">Most popular</span>
            </div>
            <div className="mt-6 flex items-baseline gap-1">
              <span className="text-6xl font-bold tracking-tight text-white">${SITE.price}</span>
              <span className="text-slate-400">/ {SITE.priceInterval}</span>
            </div>
            <p className="mt-2 text-sm text-slate-400">Model usage is billed by your provider at cost. No markup.</p>
            <ul className="mt-7 space-y-3">
              {included.map((t) => (
                <li key={t} className="flex gap-3 text-sm text-slate-300"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />{t}</li>
              ))}
            </ul>
            <button onClick={go} className="mt-8 w-full rounded-full bg-gradient-to-r from-indigo-500 to-fuchsia-500 py-3.5 font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:shadow-indigo-500/50">
              Subscribe now
            </button>
            <p className="mt-3 text-center text-xs text-slate-500">Secure checkout · Cancel anytime</p>
          </div>
        </motion.div>
      </div>
    </section>
  );
}

const FAQS = [
  ['Do I need my own API keys?', 'Yes. You add keys for the model providers you want in the encrypted vault, and you pay those providers directly at their rates.'],
  ['Is my data shared with other customers?', 'No. Every customer gets a private instance locked to their email, with its own encryption key.'],
  ['What happens when I cancel?', 'You keep access until the end of your billing period. Afterwards your instance and data are deleted within 30 days, and you can request an export first.'],
  ['Can I use it from my phone?', 'Yes. Connect the Telegram bridge and talk to your agents from anywhere. The web app works on mobile too.'],
  ['Which models are supported?', 'Gemini, OpenAI, Anthropic, DeepSeek, Groq, xAI, OpenRouter and any OpenAI-compatible custom endpoint.'],
];

function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" className="mx-auto max-w-3xl px-6 py-28">
      <motion.h2 {...reveal} className="text-center text-4xl font-bold tracking-tight text-white">Questions, answered</motion.h2>
      <div className="mt-12 space-y-3">
        {FAQS.map(([q, a], i) => (
          <motion.div key={q} {...reveal} className="rounded-xl border border-white/10 bg-white/[0.03]">
            <button onClick={() => setOpen(open === i ? null : i)} className="flex w-full items-center justify-between p-5 text-left font-medium text-white">
              {q}
              <ChevronDown className={`h-5 w-5 shrink-0 text-slate-400 transition ${open === i ? 'rotate-180' : ''}`} />
            </button>
            <AnimatePresence initial={false}>
              {open === i && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                  <p className="px-5 pb-5 text-sm leading-relaxed text-slate-400">{a}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

function FinalCta() {
  const { go } = useCheckout();
  return (
    <section className="px-6 pb-24">
      <motion.div {...reveal} className="relative mx-auto max-w-5xl overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-indigo-600/30 via-[#0b0d1c] to-fuchsia-600/30 p-12 text-center">
        <Terminal className="mx-auto h-8 w-8 text-indigo-200" />
        <h2 className="mt-4 text-3xl font-bold tracking-tight text-white sm:text-4xl">Give your agents a home that never sleeps.</h2>
        <button onClick={go} className="mt-8 rounded-full bg-white px-8 py-3.5 font-semibold text-slate-900 transition hover:bg-indigo-100">Get started — ${SITE.price}/{SITE.priceInterval}</button>
      </motion.div>
    </section>
  );
}

export function Footer(): ReactNode {
  return (
    <footer className="border-t border-white/5 py-10">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-6 text-sm text-slate-500 sm:flex-row">
        <div className="flex items-center gap-2"><LoomMark className="h-5 w-5" /> © {new Date().getFullYear()} {SITE.company}</div>
        <div className="flex gap-6">
          <a href="/terms" className="hover:text-white">Terms</a>
          <a href="/privacy" className="hover:text-white">Privacy</a>
          <a href={`mailto:${SITE.contactEmail}`} className="hover:text-white">Contact</a>
          <a href={SITE.appPath} className="hover:text-white">Sign in</a>
        </div>
      </div>
    </footer>
  );
}

export function Landing() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 120, damping: 30 });
  return (
    <div className="min-h-screen scroll-smooth bg-[#05060f] text-slate-300">
      <motion.div className="fixed inset-x-0 top-0 z-[70] h-0.5 origin-left bg-gradient-to-r from-indigo-400 to-fuchsia-400" style={{ scaleX }} />
      <Nav />
      <Hero />
      <Marquee />
      <Features />
      <How />
      <Compare />
      <Security />
      <Pricing />
      <Faq />
      <FinalCta />
      <Footer />
    </div>
  );
}
