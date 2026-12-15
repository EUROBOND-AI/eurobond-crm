/* ============ ChatAssistant.jsx — in-app AI assistant (Gemini) ============
   A floating button that opens a chat panel. It can find records, show the
   user's own tasks/enquiries/quotations, answer "how do I…" questions, and
   help create records — with a Confirm step before anything is saved.
   Multilingual (replies in the user's language) and voice-enabled
   (speak to it, it can speak back). The Gemini key lives on the server only.

   Usage:  <ChatAssistant accent="#1b3a8f" />
   Place once in the app shell and once in the admin shell.                 */
import React, { useEffect, useRef, useState } from "react";
import { api, auth } from "../lib/api.js";
import { useLocation, useNavigate } from "react-router-dom";
import eubotOrb from "../assets/eubot_orb.png";
import eubotDisc from "../assets/eubot_disc.png";
import eubotLogo from "../assets/eubot_logo.png";

/* EUVA mark.
   Bottom: the colour smoke — turned slowly AND pushed through a moving noise
   field (feTurbulence + feDisplacementMap), so its edges swell and ripple up and
   down like real smoke instead of just spinning.
   Middle: the dark disc and white ring, kept a clean circle.
   Top: the Eurobond logo, steady. */
/* small real icons for the reminder channel buttons */
function MailIcon({ size = 16, color = "currentColor" }) {
  return (<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m2 7 10 6 10-6" /></svg>);
}
function WhatsAppIcon({ size = 16, color = "currentColor" }) {
  return (<svg width={size} height={size} viewBox="0 0 24 24" fill={color}><path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38a9.9 9.9 0 0 0 4.79 1.22h.01c5.46 0 9.9-4.45 9.9-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm0 1.67c2.2 0 4.27.86 5.82 2.42a8.2 8.2 0 0 1 2.42 5.82c0 4.54-3.7 8.24-8.25 8.24a8.2 8.2 0 0 1-4.2-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.26-8.24Zm-2.9 4.1c-.14 0-.36.05-.55.26-.19.21-.73.71-.73 1.74 0 1.03.75 2.02.85 2.16.1.14 1.47 2.25 3.56 3.16.5.21.88.34 1.19.44.5.16.95.14 1.31.08.4-.06 1.23-.5 1.4-.99.18-.48.18-.9.12-.99-.05-.08-.19-.13-.4-.24-.21-.1-1.23-.61-1.42-.68-.19-.07-.33-.1-.47.11-.14.21-.54.68-.66.82-.12.14-.24.16-.45.05-.21-.1-.88-.32-1.68-1.03-.62-.55-1.04-1.24-1.16-1.45-.12-.21-.01-.32.09-.42.1-.09.21-.24.31-.36.1-.12.14-.21.21-.35.07-.14.03-.26-.02-.37-.05-.1-.47-1.14-.64-1.56-.17-.4-.34-.35-.47-.36l-.4-.01Z" /></svg>);
}

function EubotIcon({ size = 40 }) {
  const fid = "ebw" + React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const spin = (s, rev) => ({ transformBox: "view-box", transformOrigin: "128px 128px", animation: `eubotspin ${s}s linear infinite${rev ? " reverse" : ""}` });
  return (
    <span style={{ position: "relative", display: "inline-block", width: size, height: size, flexShrink: 0, animation: "eubotpulse 3.2s ease-in-out infinite alternate" }}>
      <svg viewBox="0 0 256 256" width={size} height={size} style={{ display: "block", overflow: "visible" }} aria-label="Chitra">
        <defs>
          <filter id={fid} x="-30%" y="-30%" width="160%" height="160%">
            <feTurbulence type="fractalNoise" baseFrequency="0.009" numOctaves="1" seed="7" result="n">
              <animate attributeName="baseFrequency" dur="6s" values="0.006;0.013;0.006" repeatCount="indefinite" />
            </feTurbulence>
            <feDisplacementMap in="SourceGraphic" in2="n" scale="34" xChannelSelector="R" yChannelSelector="G" result="d" />
            <feGaussianBlur in="d" stdDeviation="1.2" />
          </filter>
        </defs>
        <g filter={`url(#${fid})`}>
          <g style={spin(16)}><image href={eubotOrb} width="256" height="256" /></g>
        </g>
        <image href={eubotDisc} width="256" height="256" />
        <image href={eubotLogo} x="98" y="93.5" width="60" height="69" />
      </svg>
    </span>
  );
}

/* clean line icons (no emoji) */
const Icon = {
  mic: (c = "currentColor") => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><line x1="12" y1="19" x2="12" y2="23" /><line x1="8" y1="23" x2="16" y2="23" /></svg>),
  stop: (c = "currentColor") => (<svg width="15" height="15" viewBox="0 0 24 24" fill={c}><rect x="5" y="5" width="14" height="14" rx="3" /></svg>),
  speaker: (c = "currentColor") => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><path d="M15.54 8.46a5 5 0 0 1 0 7.07" /><path d="M19.07 4.93a10 10 0 0 1 0 14.14" /></svg>),
  send: (c = "currentColor") => (<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>),
  agent: (c = "currentColor") => (<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><polygon points="15.5 8.5 10.5 10.5 8.5 15.5 13.5 13.5" fill={c} stroke="none" /></svg>),
  trash: (c = "currentColor") => (<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>),
  newchat: (c = "currentColor") => (<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M5 12h14" /></svg>),
  hist: (c = "currentColor") => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>),
  info: (c = "currentColor") => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><circle cx="12" cy="7.6" r="0.7" fill={c} stroke="none" /></svg>),
  min: (c = "currentColor") => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>),
  close: (c = "currentColor") => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>),
};
function Waveform({ color = "#fff" }) {
  return (<span style={{ display: "inline-flex", alignItems: "center", gap: 3, height: 20 }}>
    {[0, 1, 2, 3, 4].map((i) => <span key={i} style={{ width: 3, height: 5, borderRadius: 3, background: color, animation: `eubotwave .9s ease-in-out ${i * 0.12}s infinite` }} />)}
  </span>);
}

/* recent chats are kept on this phone for a week; the company-wide record is
   saved on the server, by user. */
const HIST_KEY = "eb_euva_chats";
const HIST_WEEK = 7 * 24 * 3600 * 1000;
function loadChats() {
  try { const a = JSON.parse(localStorage.getItem(HIST_KEY) || "[]"); return (Array.isArray(a) ? a : []).filter((c) => c && Array.isArray(c.msgs) && c.msgs.length && (Date.now() - (c.at || 0)) < HIST_WEEK); } catch { return []; }
}
function saveChats(a) { try { localStorage.setItem(HIST_KEY, JSON.stringify(a.slice(0, 40))); } catch {} }

/* the dropdown sets which language the MIC listens for (speech recognition
   needs to be told); the written reply always follows the language used. */
/* screen ids EUVA can open -> the real routes (per surface) */
const APP_NAV = {
  home: "/app", customers: "/app/customers", add_customer: "/app/followup/new",
  nearby: "/app/nearby", nearby_projects: "/app/nearby-projects",
  enquiry: "/app/m/enquiry", add_enquiry: "/app/m/enquiry", quotation: "/app/m/quotation", add_quotation: "/app/m/quotation/new",
  project: "/app/m/projectProjection", add_project: "/app/project/new",
  sales_to_spec: "/app/m/salesToSpec", spec_to_sales: "/app/m/specToSales",
  expense: "/app/expense", add_expense: "/app/expense/new",
  leave: "/app/leave", apply_leave: "/app/leave/new",
  target: "/app/target", attendance: "/app/attendance",
  task: "/app/m/task", add_task: "/app/m/task", beat_plan: "/app/beat-plan", biltrax: "/app/biltrax",
  resources: "/app/resources", calendar: "/app/calendar", profile: "/app/profile",
  team: "/app/team", team_tracking: "/app/team-tracking", team_customers: "/app/team-customers",
  leave_approval: "/app/leave-approval", notifications: "/app/notifications", help: "/app/help", settings: "/app/profile", announcement: "/app/notifications",
};
const ADMIN_NAV = {
  home: "/admin/dashboards/home", dashboards: "/admin/dashboards/enquiry",
  enquiry: "/admin/sfa/enquiry", add_enquiry: "/admin/sfa/enquiry", customers: "/admin/sfa/customers",
  quotation: "/admin/sfa/quotation", add_quotation: "/admin/sfa/quotation",
  project: "/admin/sfa/project-projection", add_project: "/admin/sfa/project-projection",
  sales_to_spec: "/admin/sfa/sales-to-spec", spec_to_sales: "/admin/sfa/spec-to-sales",
  expense: "/admin/sfa/expense", leave: "/admin/sfa/leave", apply_leave: "/admin/sfa/leave",
  target: "/admin/sfa/target", attendance: "/admin/sfa/attendance", attendance_sheet: "/admin/sfa/attendance-sheet",
  checkin: "/admin/sfa/checkin", tour_report: "/admin/sfa/tour-report",
  task: "/admin/sfa/task", add_task: "/admin/sfa/task", beat_plan: "/admin/sfa/beat-plan", biltrax: "/admin/sfa/biltrax",
  products: "/admin/master/products", users: "/admin/master/users", resources: "/admin/master/resources",
  holidays: "/admin/master/holidays", ai_training: "/admin/master/ai-training", euva_history: "/admin/master/euva-history",
  notifications: "/admin/support/notification", help: "/admin/support/tickets", settings: "/admin/master/app-settings", announcement: "/admin/support/announcement",
};
const NAV_LABEL = {
  home: "Home", customers: "Customers", add_customer: "Add Customer", nearby: "Near By Customers", nearby_projects: "Near By Projects",
  enquiry: "Enquiry", add_enquiry: "Enquiry", quotation: "Quotation", add_quotation: "New Quotation", project: "Project Projection", add_project: "Add Site-Project",
  sales_to_spec: "Sales to Spec", spec_to_sales: "Spec to Sales", expense: "Expense", add_expense: "Add Expense", leave: "Leave", apply_leave: "Apply Leave",
  target: "Target", attendance: "Attendance", attendance_sheet: "Attendance Sheet", checkin: "Check-in", tour_report: "Tour Report",
  task: "Task", add_task: "Task", beat_plan: "Beat Plan", biltrax: "Biltrax", resources: "Resources & Links", calendar: "Calendar", profile: "Profile",
  team: "Team Performance", team_tracking: "Team Tracking", team_customers: "Team Customers", leave_approval: "Leave Approval", notifications: "Notifications",
  help: "Support & Help", settings: "Settings", announcement: "Announcements", products: "Products", users: "Users", ai_training: "Chitra AI Training", euva_history: "Chitra Chat History", dashboards: "Dashboards",
};

/* words that mean a screen, so a plain "open X" is handled on the device at
   once (no server, no wait). Keep common English + Telugu/Hindi forms. */
const NAV_KEYWORDS = {
  home: ["home", "హోమ్", "होम"],
  attendance_sheet: ["attendance sheet", "హాజరు షీట్", "అటెండెన్స్ షీట్"],
  attendance: ["attendance", "అటెండెన్స్", "హాజరు", "हाज़िरी", "hajiri"],
  customers: ["customer", "కస్టమర్", "కష్టమర్", "ఖాతాదారు", "follow up", "followup", "ఫాలో"],
  enquiry: ["enquiry", "enquiries", "ఎంక్వైరీ", "ఎంక్వయిరీ", "ఎన్‌క్వైరీ", "lead", "లీడ్"],
  quotation: ["quotation", "quote", "కొటేషన్", "కోటేషన్"],
  expense: ["expense", "ఖర్చు", "ఎక్స్‌పెన్స్", "खर्च"],
  leave: ["leave", "లీవ్", "సెలవు", "छुट्टी"],
  target: ["target", "టార్గెట్", "లక్ష్యం"],
  task: ["task", "టాస్క్", "పని"],
  project: ["project", "ప్రాజెక్ట్", "ప్రాజక్ట్"],
  biltrax: ["biltrax", "బిల్ట్రాక్స్"],
  beat_plan: ["beat plan", "బీట్"],
  resources: ["resource", "catalogue", "catalog", "రిసోర్స్", "వీడియో", "కేటలాగ్"],
  calendar: ["calendar", "క్యాలెండర్", "కేలండర్"],
  profile: ["profile", "ప్రొఫైల్", "ప్రొఫైల్"],
  settings: ["settings", "setting", "సెట్టింగ్", "సెట్టింగ్స్"],
  announcement: ["announcement", "headline", "హెడ్‌లైన్", "హెడ్ లైన్", "ప్రకటన"],
  notifications: ["notification", "నోటిఫికేషన్", "నోటిఫికేషన్స్"],
  help: ["help", "support", "హెల్ప్", "సపోర్ట్"],
  products: ["product", "ప్రొడక్ట్", "ఉత్పత్తి"],
  users: ["users", "staff list", "యూజర్", "సిబ్బంది జాబితా"],
  ai_training: ["ai training", "euva training", "ఏఐ ట్రైనింగ్"],
  euva_history: ["chat history", "euva history", "చాట్ హిస్టరీ"],
  team: ["team performance", "టీమ్ పెర్ఫార్మెన్స్"],
  team_tracking: ["team tracking", "టీమ్ ట్రాకింగ్"],
  nearby: ["near by customer", "nearby customer", "దగ్గర కస్టమర్"],
};
const BTN_SYN = {
  "show": "show", "చూపించు": "show", "చూపు": "show", "షో": "show", "షూ": "show", "షోవ్": "show", "chupinchu": "show", "chupu": "show", "shoo": "show", "sho": "show",
  "add": "add", "యాడ్": "add", "కొత్త": "add", "new": "add", "add new": "add",
  "search": "search", "వెతుకు": "search", "సెర్చ్": "search",
  "refresh": "refresh", "రిఫ్రెష్": "refresh", "reload": "refresh",
  "submit": "submit", "సబ్మిట్": "submit",
  "save": "save", "సేవ్": "save",
  "export": "export", "ఎక్స్‌పోర్ట్": "export",
  "download": "download", "డౌన్‌లోడ్": "download",
  "filter": "filter", "ఫిల్టర్": "filter",
  "edit": "edit", "ఎడిట్": "edit",
  "apply": "apply", "అప్లై": "apply",
};
const CLICK_VERB = /\b(click|press|tap|clik)\b|క్లిక్|నొక్కు|నొక్కం|క్లిక్ చెయ్|press chey/i;
const NAV_OPEN = /\b(open|go to|goto|take me|show me the|jao|kholo)\b|ఓపెన్|తెర|వెళ్|చూపించు|खोल|चल/i;
const WORKFLOW_HINTS = {
  attendance_sheet: "Say show to load it. Then say a person's name to pick them, then view timeline or absent.",
  attendance: "Say show to load it, then a person's name.",
  checkin: "Say show to load today's check-ins, then a person's name.",
  enquiry: "Say add for a new enquiry, or a firm name to find one. Then win, or a remark.",
  customers: "Say add for a new customer, or a name to find one.",
  add_customer: "Tell me: customer name …, mobile …, then save.",
  quotation: "Say add for a new quotation, or a name to find one.",
  expense: "Say add to add an expense.",
  add_expense: "Tell me: amount …, category …, then save.",
  leave: "Say apply to apply for leave.",
  task: "Say add for a new task.",
  products: "Tell me a product or grade to look up.",
  biltrax: "Say a project name, or add a follow-up.",
  project: "Say add for a new site-project, or a name to find one.",
  tour_report: "Say a person's name to see their route and km.",
  target: "Say add to add a sales or specs entry.",
};
const SELECT_VERB = /\b(select|choose|pick)\b|సెలెక్ట్|ఎంచు|ఎంపిక/i;
const HELP_ASK = /\b(what next|whats next|next step|what to do|what can i do|what now|help)\b|ఏం చేయాలి|తరువాత|తర్వాత ఏమి|ఎలా|next em/i;
const NAV_DATA = /\b(all|states|state wise|total|how many|count|filter|list|breakdown|summary|report)\b|ఎన్ని|మొత్తం|వారీగా|ఉన్నాయి|జాబితా|ఫిల్టర్/i;

const LANGS = [
  { code: "en-IN", label: "English" },
  { code: "te-IN", label: "తెలుగు" },
  { code: "hi-IN", label: "हिन्दी" },
  { code: "ta-IN", label: "தமிழ்" },
  { code: "mr-IN", label: "मराठी" },
  { code: "kn-IN", label: "ಕನ್ನಡ" },
];

const SR = (typeof window !== "undefined") && (window.SpeechRecognition || window.webkitSpeechRecognition);
/* Inside the Android app the browser voice APIs are missing, so the native
   plugins are used there (SpeechRecognition / TextToSpeech, added in the APK). */
function capPlug(n) {
  try {
    const C = typeof window !== "undefined" ? window.Capacitor : null;
    return C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins[n] ? C.Plugins[n] : null;
  } catch { return null; }
}
const canTTS = (typeof window !== "undefined") && "speechSynthesis" in window;
function SR_OK() { try { return !!(SR || capPlug("SpeechRecognition")); } catch { return false; } }

/* one-tap starters on the empty screen */
const SUGGEST_APP = ["My schedule today", "My sales vs target", "Add a new customer", "Add remark + next visit", "My enquiries", "Apply leave"];
const SUGGEST_ADMIN = ["Brandwise sales this year", "Regionwise sales & achievement %", "Top sales persons by value", "Enquiries this month by source", "Today's attendance", "Quotation value this month"];

export default function ChatAssistant({ accent = "#1b3a8f", bottom = 18, surface = "admin", side = "right" }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState([]);            // {role:'user'|'model'|'note', text, action?}
  const [input, setInput] = useState("");
  const [copiedI, setCopiedI] = useState(null);    // which message was just copied
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceOut, setVoiceOut] = useState(() => { try { return localStorage.getItem("eb_ai_voice") !== "0"; } catch { return true; } });
  const [lang, setLang] = useState(() => { try { return localStorage.getItem("eb_ai_lang") || "en-IN"; } catch { return "en-IN"; } });
  const [pending, setPending] = useState(null);    // {type:'create', module, fields}
  /* for a reminder confirm card: which channels to deliver on (tick any). */
  const [remCh, setRemCh] = useState({ chitra: true, mail: false, whatsapp: false });
  useEffect(() => {
    if (pending && pending.type === "reminder") {
      setRemCh({ chitra: true, mail: pending.act === "mail" || !!pending.mail, whatsapp: pending.act === "whatsapp" });
    }
  }, [pending]);
  const [activeId, setActiveId] = useState(() => Date.now());
  const [chats, setChats] = useState(() => loadChats());
  const [showHist, setShowHist] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [agent, setAgent] = useState(() => { try { return localStorage.getItem("eb_euva_agent") === "1"; } catch { return false; } });
  const nav = useNavigate();
  const selfNav = useRef(false);
  const listeningRef = useRef(false);
  const openRef = useRef(false);
  const agentRef = useRef(false);
  const pendingRef = useRef(false);
  const busyRef = useRef(false);
  const currentScreenRef = useRef("");
  const listRef = useRef(null);
  const recRef = useRef(null);
  const FABSZ = 62;
  /* the floating button can be dragged anywhere and remembers where it was put
     (separately for the app and the admin panel). */
  const [pos, setPos] = useState(() => { try { const v = JSON.parse(localStorage.getItem("eb_eubot_pos_" + surface) || "null"); if (v && typeof v.x === "number") return v; } catch {} return null; });
  const drag = useRef({ active: false, moved: false, sx: 0, sy: 0, ox: 0, oy: 0 });
  useEffect(() => {
    if (pos) return;
    const W = window.innerWidth, H = window.innerHeight, gap = (bottom || 16);
    setPos(side === "right" ? { x: W - FABSZ - 14, y: H - FABSZ - gap - 44 } : { x: 14, y: H - FABSZ - gap - 44 });
  }, []);
  useEffect(() => { if (pos) { try { localStorage.setItem("eb_eubot_pos_" + surface, JSON.stringify(pos)); } catch {} } }, [pos]);
  const clampPos = (x, y) => { const W = window.innerWidth, H = window.innerHeight; return { x: Math.max(-Math.round(FABSZ * 0.74), Math.min(W - Math.round(FABSZ * 0.26), x)), y: Math.max(64, Math.min(H - FABSZ - 10, y)) }; };
  function onFabDown(e) {
    const cur = pos || { x: 14, y: window.innerHeight - 120 };
    drag.current = { active: true, moved: false, sx: e.clientX, sy: e.clientY, ox: cur.x, oy: cur.y };
    window.addEventListener("pointermove", onFabMove);
    window.addEventListener("pointerup", onFabUp);
    try { e.target.setPointerCapture && e.target.setPointerCapture(e.pointerId); } catch {}
  }
  function onFabMove(e) {
    if (!drag.current.active) return;
    const dx = e.clientX - drag.current.sx, dy = e.clientY - drag.current.sy;
    if (Math.abs(dx) + Math.abs(dy) > 6) drag.current.moved = true;
    setPos(clampPos(drag.current.ox + dx, drag.current.oy + dy));
  }
  function onFabUp() {
    window.removeEventListener("pointermove", onFabMove);
    window.removeEventListener("pointerup", onFabUp);
    const wasMoved = drag.current.moved;
    drag.current.active = false;
    if (!wasMoved) { setOpen(true); return; }
    /* shoved to an edge -> tuck it half into the edge (a small peeking handle);
       otherwise rest at a normal margin. Either way, tap it to open, drag to move. */
    setPos((p) => {
      const W = window.innerWidth;
      let x;
      if (p.x < 28) x = -Math.round(FABSZ * 0.66);
      else if (p.x > W - FABSZ - 28) x = W - Math.round(FABSZ * 0.34);
      else x = (p.x + FABSZ / 2) < W / 2 ? 14 : W - FABSZ - 14;
      return clampPos(x, p.y);
    });
  }

  useEffect(() => { try { localStorage.setItem("eb_ai_lang", lang); } catch {} }, [lang]);
  useEffect(() => { try { localStorage.setItem("eb_ai_voice", voiceOut ? "1" : "0"); } catch {} }, [voiceOut]);
  useEffect(() => { try { localStorage.setItem("eb_euva_agent", agent ? "1" : "0"); } catch {} }, [agent]);
  useEffect(() => { listeningRef.current = listening; }, [listening]);
  useEffect(() => { openRef.current = open; }, [open]);
  useEffect(() => { agentRef.current = agent; }, [agent]);
  useEffect(() => { pendingRef.current = !!pending; }, [pending]);
  useEffect(() => { busyRef.current = busy; }, [busy]);
  useEffect(() => { if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight; }, [msgs, busy, pending]);
  /* load TTS voices up front (getVoices is async the first time) */
  useEffect(() => { if (canTTS) { try { window.speechSynthesis.getVoices(); window.speechSynthesis.onvoiceschanged = () => {}; } catch {} } }, []);
  /* keep this chat in the 7-day on-phone history */
  useEffect(() => {
    if (!msgs.length) return;
    /* title from the first user line; for an AI-opened chat (reminder / weekly
       report — no user line) use the first line of Chitra's message so it is
       recognisable in history */
    const firstUser = (msgs.find((m) => m.role === "user") || {}).text;
    const title = firstUser || (msgs[0] && msgs[0].text ? String(msgs[0].text).replace(/\s*\n\s*/g, " ").trim().slice(0, 48) : "Chat");
    const isAi = !msgs.some((m) => m.role === "user");   // AI-opened (reminder / report) — no server chatId, exempt from prune
    setChats((prev) => {
      const rest = prev.filter((c) => c.id !== activeId);
      const next = [{ id: activeId, at: Date.now(), title: String(title).slice(0, 48), msgs, ai: isAi }, ...rest]
        .filter((c) => (Date.now() - (c.at || 0)) < HIST_WEEK).slice(0, 40);
      saveChats(next); return next;
    });
  }, [msgs]);
  function newChat() { setMsgs([]); setPending(null); setInput(""); setShowHist(false); setShowInfo(false); setActiveId(Date.now()); stopSpeaking(); }
  function openChat(c) { stopSpeaking(); setMsgs(Array.isArray(c.msgs) ? c.msgs : []); setActiveId(c.id); setPending(null); setShowHist(false); }
  /* Another screen (a weekend-report notification) can open Chitra and drop the
     prepared report straight in as Chitra's message, ready for follow-up. */
  useEffect(() => {
    const h = (e) => {
      setOpen(true); setShowHist(false); setShowInfo(false); stopSpeaking();
      const rpt = e && e.detail && e.detail.report;
      const rhtml = e && e.detail && e.detail.reportHtml;
      if (rpt || rhtml) { setActiveId(Date.now()); setPending(null); setMsgs([{ role: "model", text: String(rpt || ""), html: rhtml || "" }]); }
    };
    window.addEventListener("eb-open-chitra", h);
    return () => window.removeEventListener("eb-open-chitra", h);
  }, []);
  /* EUVA opens a screen for the user. It navigates the app underneath and the
     chat stays open, so the next command can follow. */
  function goScreen(screen) {
    const map = surface === "admin" ? ADMIN_NAV : APP_NAV;
    const path = map[screen];
    if (!path) { setMsgs((m) => [...m, { role: "note", text: "I can't open that screen from here." }]); return; }
    selfNav.current = true;                    // don't let my own navigation close the chat
    try { nav(path); } catch {}
    currentScreenRef.current = screen;
    if (agentRef.current) { const h = screenHint(screen); setMsgs((m) => [...m, { role: "note", text: "Opened " + (NAV_LABEL[screen] || screen) + ". " + h }]); speak(h); }
    else setMsgs((m) => [...m, { role: "note", text: "Opened " + (NAV_LABEL[screen] || screen) + " — tap the top to see it." }]);
  }
  /* a plain "open X" command -> which screen (resolved on the device, instantly).
     Returns a screen id only for a clear, short open command, so data questions
     like "enquiry dashboard all states" still go to EUVA. */
  function localNav(text) {
    const t = " " + text.toLowerCase().trim() + " ";
    if (NAV_DATA.test(t)) return null;
    if (t.trim().split(/\s+/).length > 6) return null;
    const map = surface === "admin" ? ADMIN_NAV : APP_NAV;
    let best = null;
    for (const [screen, words] of Object.entries(NAV_KEYWORDS)) {
      if (!map[screen]) continue;
      for (const w of words) { if (t.includes(w)) { if (!best || w.length > best.len) best = { screen, len: w.length }; } }
    }
    if (!best) return null;
    return NAV_OPEN.test(t) ? best.screen : null;   // only "open X", never a bare keyword mid-form
  }
  /* click a visible button/link on the CURRENT screen by its name (Show, Add,
     Search, Refresh, Submit…). Works on any screen because the whole app is one
     page. EUVA's own controls are skipped (data-euva). */
  const euvaVis = (el) => { try { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && el.offsetParent !== null && getComputedStyle(el).visibility !== "hidden"; } catch { return false; } };
  function clickOnScreen(phrase) {
    try {
      const norm = (s) => String(s || "").replace(/[^a-z0-9 ]/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
      const want = norm(phrase);
      const words = want.split(" ").filter(Boolean);
      if (!words.length) return false;
      const els = Array.from(document.querySelectorAll("button, a, [role='button'], input[type='submit'], input[type='button']"))
        .filter((el) => !el.closest("[data-euva]") && euvaVis(el));
      const score = (el) => {
        const tx = norm(el.textContent || el.value || el.getAttribute("title") || el.getAttribute("aria-label"));
        if (!tx) return 0;
        if (tx === want) return 100;
        if (words.every((w) => tx.includes(w))) return 70 - Math.min(25, tx.length);
        if (tx.split(" ")[0] === words[0]) return 55;
        if (tx.includes(words[0]) && words[0].length >= 3) return 35 - Math.min(15, tx.length);
        return 0;
      };
      let best = null, bs = 0;
      for (const el of els) { const sc = score(el); if (sc > bs) { bs = sc; best = el; } }
      if (best && bs >= 35) { best.click(); return true; }
      return false;
    } catch { return false; }
  }
  /* type a value into the screen's search / filter box and trigger it */
  function fillOnScreen(value) {
    try {
      const v = String(value).trim(); if (!v) return false;
      const inputs = Array.from(document.querySelectorAll("input[type='text'], input[type='search'], input:not([type]), textarea"))
        .filter((el) => !el.closest("[data-euva]") && euvaVis(el) && !el.disabled && !el.readOnly);
      if (!inputs.length) return false;
      const pref = inputs.find((el) => /search|filter|name|type|find|enter|వెతుక|పేరు/i.test((el.placeholder || "") + " " + (el.getAttribute("aria-label") || ""))) || inputs[0];
      const proto = pref.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
      pref.focus(); setter.call(pref, v);
      pref.dispatchEvent(new Event("input", { bubbles: true }));
      pref.dispatchEvent(new Event("change", { bubbles: true }));
      pref.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
      pref.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
      return true;
    } catch { return false; }
  }
  /* "click the Show button", "show button click chey", "view timeline" -> the
     button text/phrase to click on the current screen. */
  function localClick(text) {
    const t = " " + text.toLowerCase() + " ";
    const hasVerb = CLICK_VERB.test(t);
    const short = text.trim().split(/\s+/).length <= 2;
    let target = null, tl = 0;
    for (const k of Object.keys(BTN_SYN)) { if (t.includes(k)) { if (k.length > tl) { tl = k.length; target = BTN_SYN[k]; } } }
    if (target && (hasVerb || short)) return target;   // "show" / "add" alone also works
    if (!hasVerb) return null;
    const cleaned = t.replace(/\b(click|press|tap|clik|the|button|btn|on|please|now|chey|cheyyi|chesi|screen|this|here|a|an|do|open)\b/gi, " ")
      .replace(/క్లిక్|నొక్కు|బటన్|మీద|చెయ్|చేసి|ని|ను|చూడు/g, " ")
      .replace(/[^a-z0-9 ]/gi, " ").replace(/\s+/g, " ").trim();
    return cleaned.length >= 2 ? cleaned : null;   // may be multi-word ("view timeline")
  }
  /* "filter Ashok", "Ashok ni filter chey", "search ABC" -> the value to type. */
  function localFilter(text) {
    const t = " " + text.toLowerCase() + " ";
    if (!(/\b(filter|search|find)\b/i.test(t) || /ఫిల్టర్|వెతుక|సెర్చ్/.test(text))) return null;
    const val = text.replace(/\b(filter|search|find|by|the|name|chey|cheyyi|chesi|please|now|do|for)\b/gi, " ")
      .replace(/ఫిల్టర్|వెతుకు|వెతకు|సెర్చ్|చెయ్|చేసి|పేరు|ని|ను|కోసం/g, " ")
      .replace(/\s+/g, " ").trim();
    return val.length >= 2 ? val : null;
  }
  /* type a value into a form field named by the user, e.g. "customer name Karthik",
     "contact person Ravi", "amount 5000". Handles text inputs and dropdowns. */
  const FILL_FIELDS = [
    { say: ["customer name", "firm name", "party name", "company name"], find: ["customer", "firm", "party", "company"] },
    { say: ["contact person", "contact name", "person name"], find: ["contact person", "contact name", "person"] },
    { say: ["phone number", "contact number", "mobile number", "mobile", "phone", "number"], find: ["mobile", "phone", "contact number", "number"] },
    { say: ["email id", "email", "mail"], find: ["email", "mail"] },
    { say: ["order value", "amount", "value", "price"], find: ["amount", "value", "price"] },
    { say: ["quantity", "qty"], find: ["quantity", "qty"] },
    { say: ["product name", "product"], find: ["product"] },
    { say: ["remark", "note", "comment", "notes"], find: ["remark", "note", "comment"] },
    { say: ["full address", "address"], find: ["address"] },
    { say: ["state"], find: ["state"] },
    { say: ["city", "area", "location"], find: ["city", "area", "location"] },
    { say: ["designation"], find: ["designation"] },
    { say: ["title"], find: ["title"] },
    { say: ["firm", "customer"], find: ["customer", "firm", "party", "company"] },
    { say: ["name"], find: ["name"] },
  ];
  const FILL_PHRASES = FILL_FIELDS.flatMap((f) => f.say.map((phrase) => ({ phrase, find: f.find }))).sort((a, b) => b.phrase.length - a.phrase.length);
  function labelTextOf(el) {
    const parts = [];
    try { if (el.id) { const l = document.querySelector('label[for="' + (window.CSS && CSS.escape ? CSS.escape(el.id) : el.id) + '"]'); if (l) parts.push(l.textContent); } } catch {}
    const wrap = el.closest && el.closest("label"); if (wrap) parts.push(wrap.textContent);
    let prev = el.previousElementSibling, hops = 0;
    while (prev && hops < 2) { if (/^(label|span|div|p|b|strong)$/i.test(prev.tagName)) parts.push(prev.textContent); prev = prev.previousElementSibling; hops++; }
    parts.push(el.placeholder || "", el.getAttribute("aria-label") || "", el.getAttribute("name") || "");
    return parts.join(" ").toLowerCase();
  }
  function fillFieldByLabel(findTerms, value) {
    try {
      const any = findTerms.includes("__any__");
      const cands = Array.from(document.querySelectorAll("input, textarea, select"))
        .filter((el) => !el.closest("[data-euva]") && euvaVis(el) && !el.disabled && !el.readOnly && !/^(checkbox|radio|button|submit|file|hidden)$/i.test(el.type || ""));
      let best = null, bs = -1;
      if (any) { best = (document.activeElement && cands.includes(document.activeElement)) ? document.activeElement : cands.find((el) => !el.value) || cands[0]; }
      else { for (const el of cands) { const lt = labelTextOf(el); let sc = 0; for (const f of findTerms) if (lt.includes(f)) sc = Math.max(sc, f.length); if (sc > bs) { bs = sc; best = el; } } if (bs <= 0) best = null; }
      if (!best) return false;
      if (best.tagName === "SELECT") {
        const opt = Array.from(best.options).find((o) => o.text.toLowerCase().includes(String(value).toLowerCase()));
        if (!opt) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set; setter.call(best, opt.value);
        best.dispatchEvent(new Event("change", { bubbles: true })); return true;
      }
      const proto = best.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value").set; best.focus(); setter.call(best, value);
      best.dispatchEvent(new Event("input", { bubbles: true })); best.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    } catch { return false; }
  }
  function localTypeField(text) {
    const t = text.toLowerCase();
    for (const { phrase, find } of FILL_PHRASES) {
      const idx = t.indexOf(phrase);
      if (idx !== -1) {
        let value = text.slice(idx + phrase.length).trim();
        value = value.replace(/^(ki|ku|is|:|-|=|ani|అని|కి|కు|లో)\s*/i, "").trim();
        value = value.replace(/\s*(ani type chey|ani rayi|ani pettu|type chey|అని|చెయ్|పెట్టు|రాయి)\s*$/i, "").trim();
        if (value.length >= 1 && !/^(click|open|show|chey|cheyyi)$/i.test(value)) return { find, value };
      }
    }
    const m = t.match(/\b(type|enter|fill)\b/) || text.match(/టైప్|రాయి|పెట్టు/);
    if (m) {
      let value = text.replace(/.*\b(type|enter|fill)\b/i, "").replace(/టైప్|రాయి|పెట్టు|చెయ్|అని/g, "").trim();
      if (value.length >= 1) return { find: ["__any__"], value };
    }
    return null;
  }
  /* pick an option in a dropdown by its text, e.g. a sales person on the
     Attendance Sheet. Returns the chosen option text, or null. */
  function selectOnScreen(value) {
    try {
      const want = String(value).toLowerCase().trim();
      if (want.length < 2) return null;
      const sels = Array.from(document.querySelectorAll("select")).filter((el) => !el.closest("[data-euva]") && euvaVis(el) && !el.disabled);
      let best = null, bopt = null, bs = 0;
      for (const sel of sels) {
        for (const o of Array.from(sel.options)) {
          const ot = String(o.text || "").toLowerCase().trim();
          if (ot.length < 2) continue;
          let sc = 0;
          if (ot === want) sc = 100; else if (ot.includes(want)) sc = 80 - Math.min(20, ot.length - want.length); else if (want.includes(ot) && ot.length >= 4) sc = 60;
          if (sc > bs) { bs = sc; best = sel; bopt = o; }
        }
      }
      if (best && bopt && bs >= 55) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set; setter.call(best, bopt.value);
        best.dispatchEvent(new Event("change", { bubbles: true }));
        return bopt.text;
      }
      return null;
    } catch { return null; }
  }
  function localSelect(text) {
    if (!SELECT_VERB.test(text)) return null;
    const v = text.replace(/\b(select|choose|pick|the|option|please|chey|cheyyi|chesi)\b/gi, " ").replace(/సెలెక్ట్|ఎంచు|ఎంపిక|చెయ్|చేసి|ని|ను/g, " ").replace(/\s+/g, " ").trim();
    return v.length >= 2 ? v : null;
  }
  function screenHint(scr) { return (scr && WORKFLOW_HINTS[scr]) || "Say open <screen>, click <button>, a name to filter, or ask me anything."; }
  /* keep the mic live in hands-free agent mode */
  function armMic() {
    if (!SR_OK() || listeningRef.current || busyRef.current || pendingRef.current) return;
    toggleMic();
  }
  function stopMic() {
    try { recRef.current && recRef.current.stop(); } catch {}
    const P = capPlug("SpeechRecognition"); if (P) { try { P.stop(); } catch {} }
    setListening(false);
  }
  /* The agent button: ON -> get the chat out of the way and listen hands-free,
     so EUVA drives the visible app as you speak. OFF -> back to normal. */
  function toggleAgent() {
    const on = !agent;
    setAgent(on);
    if (on) { setOpen(false); setShowHist(false); setShowInfo(false); stopSpeaking(); setTimeout(armMic, 450); }
    else { stopMic(); stopSpeaking(); }
  }
  function deleteChat(id) {
    setChats((prev) => { const next = prev.filter((c) => c.id !== id); saveChats(next); return next; });
    try { api.euvaDeleteChat && api.euvaDeleteChat(id); } catch {}   // also remove it from the admin history
    if (id === activeId) newChat();
  }
  /* using a bottom-nav button (Home / Attendance / Target / Profile) or opening
     any screen closes EUVA, so it is out of the way the moment you move on. */
  const loc = useLocation();
  const firstLoc = useRef(true);
  useEffect(() => {
    /* remember which screen we're on, for "what next?" guidance */
    try {
      const map = surface === "admin" ? ADMIN_NAV : APP_NAV; let found = "";
      for (const [scr, pth] of Object.entries(map)) { if (loc.pathname === pth || loc.pathname.startsWith(pth + "/")) { if (!found || map[found].length < pth.length) found = scr; } }
      currentScreenRef.current = found;
    } catch {}
    if (firstLoc.current) { firstLoc.current = false; return; }
    if (selfNav.current) { selfNav.current = false; return; }   // EUVA drove here on purpose — stay open
    setOpen(false); stopSpeaking();
  }, [loc.pathname]);
  /* when the panel opens, drop from the on-phone list any chat the admin has
     deleted on the server (a chat with a reply that the server no longer has). */
  useEffect(() => {
    if (!open) return;
    let alive = true;
    (async () => {
      try {
        const d = await api.euvaMyChats();
        if (!alive || !d || !d.ok || !Array.isArray(d.chatIds)) return;
        const keep = new Set(d.chatIds.map(String));
        setChats((prev) => {
          const next = prev.filter((c) => {
            if (c.ai) return true;   // AI-generated (reminder / report) chats live only on the phone — never prune
            const hasReply = Array.isArray(c.msgs) && c.msgs.some((m) => m.role === "model");
            return hasReply ? keep.has(String(c.id)) : true;
          });
          saveChats(next); return next;
        });
      } catch {}
    })();
    return () => { alive = false; };
  }, [open]);

  const name = (auth.user && (auth.user.name || auth.user.fullName)) || "";
  const isAdminUser = !!(auth.user && (auth.user.owner || /admin/i.test(String(auth.user.role || ""))));

  /* text prepared for the voice: drop links, markdown AND emojis/symbols, so it
     reads the sentence and never spells an emoji out loud */
  const EMOJI = /([\u2190-\u21FF\u2300-\u27BF\u2B00-\u2BFF\u2600-\u26FF\uFE00-\uFE0F\u2022\u200D\u2713\u2714\u2716\u2717]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|\uD83E[\uDC00-\uDFFF])/g;
  const speechClean = (t) => String(t).replace(/https?:\/\/\S+/g, "").replace(EMOJI, "").replace(/[*_#`>~]/g, "").replace(/\s+/g, " ").trim();

  /* detect the language of the REPLY from its script, so Telugu is spoken by a
     Telugu voice (not Hindi), whatever the dropdown is set to */
  function detectLang(t) {
    if (/[ఀ-౿]/.test(t)) return "te-IN";  // Telugu
    if (/[஀-௿]/.test(t)) return "ta-IN";  // Tamil
    if (/[ಀ-೿]/.test(t)) return "kn-IN";  // Kannada
    if (/[ऀ-ॿ]/.test(t)) return "hi-IN";  // Devanagari (Hindi / Marathi)
    return lang || "en-IN";
  }
  function pickVoice(code) {
    try {
      const vs = window.speechSynthesis.getVoices() || [];
      const base = code.split("-")[0];
      return vs.find((v) => v.lang === code) || vs.find((v) => v.lang && v.lang.replace("_", "-").startsWith(base)) || null;
    } catch { return null; }
  }
  function stopSpeaking() {
    const T = capPlug("TextToSpeech");
    if (T) { try { T.stop(); } catch {} }
    try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch {}
  }
  function speak(text, force = false) {
    if ((!voiceOut && !force) || !text) return;
    const T = capPlug("TextToSpeech");
    if (T) {
      const clean = speechClean(text);
      const code = detectLang(clean);
      Promise.resolve(T.stop ? T.stop() : null).catch(() => {})
        .then(() => T.speak({ text: clean, lang: code, rate: 1.0, pitch: 1.0, volume: 1.0, category: "ambient" }))
        .catch(() => { try { T.speak({ text: clean, lang: "en-IN", rate: 1.0, pitch: 1.0, volume: 1.0, category: "ambient" }); } catch {} });
      return;
    }
    if (!canTTS) return;
    try {
      window.speechSynthesis.cancel();
      const clean = speechClean(text);
      const code = detectLang(clean);
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = code;
      const v = pickVoice(code);
      if (v) u.voice = v;
      u.rate = 1; u.pitch = 1;
      window.speechSynthesis.speak(u);
    } catch {}
  }

  /* Typed question -> text reply (no voice). Spoken question -> the answer is
     read aloud. So "chat" stays chat and "talk" talks back. The speaker toggle
     can still force voice for typed questions if someone turns it on. */
  async function send(text, spoken = false) {
    const t = (text ?? input).trim();
    if (!t || busy) return;
    try { const L = detectLang(t); if (L) setLang(L); } catch {}   // reply & voice follow the language used
    setVoiceOut(spoken);            // mic -> speaker on, typing -> speaker off
    stopSpeaking();                       // any running reply stops the moment a new one starts
    const history = [...msgs.filter((m) => m.role === "user" || m.role === "model"), { role: "user", text: t }];
    setMsgs((m) => [...m, { role: "user", text: t }]);
    setInput("");
    setPending(null);
    setBusy(true);
    /* "my weekly / last week report" → show the real visual report CARD (which
       can be saved as an image), not an AI-typed text/ASCII table */
    if (/\b(week(ly)?\s*report|last\s*week.*report|report.*last\s*week|my\s*report|weekly\s*summary|report\s*(photo|image|card))\b/i.test(t)) {
      try {
        const d = await api.myWeek();
        if (d && d.html) setMsgs((m) => [...m, { role: "model", text: "Here's your last week report 👇", html: d.html }]);
        else setMsgs((m) => [...m, { role: "model", text: "I couldn't build your weekly report right now." }]);
      } catch (e) {
        setMsgs((m) => [...m, { role: "model", text: "Couldn't load your report. " + (e.message || "") }]);
      }
      setBusy(false);
      return;
    }
    try {
      const d = await api.aiChat(history.map((m) => ({ role: m.role, text: m.text })), activeId, { agent, surface });
      const reply = (d && d.reply) || "…";
      setMsgs((m) => [...m, { role: "model", text: reply }]);
      if (d && d.action && (d.action.type === "create" || d.action.type === "update" || d.action.type === "delete" || d.action.type === "reminder")) setPending(d.action);
      if (spoken) speak(reply);
    } catch (e) {
      setMsgs((m) => [...m, { role: "model", text: "Sorry — couldn't reach the assistant. " + (e.message || "") }]);
    }
    setBusy(false);
  }

  /* the phone's position, for a customer added without an address */
  function gpsNow() {
    return new Promise((res) => {
      if (!navigator.geolocation) return res(null);
      let done = false;
      const t = setTimeout(() => { if (!done) { done = true; res(null); } }, 9000);
      navigator.geolocation.getCurrentPosition(
        (p) => { if (!done) { done = true; clearTimeout(t); res({ lat: p.coords.latitude, lng: p.coords.longitude }); } },
        () => { if (!done) { done = true; clearTimeout(t); res(null); } },
        { enableHighAccuracy: true, timeout: 8000 });
    });
  }

  /* Save what EUVA prepared — only ever on the user's tap.
     create → a new record; update → read the record fresh, apply the change
     (set fields, append to a list) and write it back, so nothing typed on
     another screen in the meantime is lost. Then the same follow-ups the
     normal screens do: phone reminder for a next call/visit, notifications. */
  async function confirmEntry() {
    if (!pending) return;
    const p = pending;
    setBusy(true);
    try {
      let label = "";
      if (p.type === "delete") {
        await api.remove(p.module, p.id);
        label = `🗑 ${p.title || "Record"} deleted.`;
        setMsgs((m) => [...m, { role: "note", text: label }]);
        if (agentRef.current) speak(label);
        setPending(null); setBusy(false);
        if (agentRef.current) setTimeout(armMic, 700);
        return;
      }
      if (p.type === "reminder") {
        const me = (auth.user && auth.user.name) || name || "";
        /* the channels the user ticked on the card (chitra / mail / whatsapp).
           They apply to a personal reminder — a mail / whatsapp / task to someone
           else keeps its own act. */
        const channels = Object.keys(remCh).filter((k) => remCh[k]);
        const isPersonal = (p.act || "remind") === "remind";
        await api.create("reminder", {
          what: p.what, dueAt: p.dueAt, whenLabel: p.whenLabel, act: p.act || "remind",
          mailTo: p.mailTo || "", waSelf: isPersonal ? !!remCh.whatsapp : !!p.waSelf,
          assignee: p.assignee || "", byName: p.byName || me, byMobile: p.byMobile || "", byEmail: p.byEmail || "",
          /* the RESOLVED recipient's real contact, so delivery reaches them (not the setter) */
          toName: p.toName || "", toEmail: p.toEmail || "", toMobile: p.toMobile || "", toDept: p.toDept || "",
          to: me, done: false, from: "Chitra", createdBy: me,
          mail: isPersonal ? !!remCh.mail : !!p.mail, email: p.email || "",
          channels, at: new Date().toISOString(),
        });
        const chTxt = channels.map((k) => (k === "chitra" ? "Chitra" : k === "mail" ? "Mail" : "WhatsApp")).join(", ");
        const label = p.act === "mail" ? `📧 Scheduled — I'll email ${p.mailTo} on ${p.whenLabel}.`
          : p.act === "whatsapp" ? `📱 Scheduled — I'll WhatsApp ${p.mailTo ? "them" : "you"} on ${p.whenLabel}.`
          : p.act === "task" ? `📋 Scheduled — I'll assign this task to ${p.assignee} on ${p.whenLabel}.`
          : `⏰ Reminder set for ${p.whenLabel} — via ${chTxt || "Chitra"}.`;
        setMsgs((m) => [...m, { role: "note", text: label }]);
        if (agentRef.current) speak(label);
        setPending(null); setBusy(false);
        if (agentRef.current) setTimeout(armMic, 700);
        return;
      }
      if (p.type === "update") {
        const cur = await api.get(p.module, p.id);
        const rec = { ...((cur && cur.record && cur.record.data) || {}) };
        const set = { ...(p.set || {}) };
        const su = set.__statusUnless; delete set.__statusUnless;
        Object.assign(rec, set);
        if (su && !(su.keep || []).includes(String(rec.status || "").toLowerCase())) rec.status = su.value;
        Object.entries(p.push || {}).forEach(([k, v]) => { rec[k] = [...(Array.isArray(rec[k]) ? rec[k] : []), v]; });
        delete rec._id;
        await api.update(p.module, p.id, rec);
        label = `✓ ${p.title || "Updated"} saved (#${p.id}).`;
      } else {
        const fields = { ...(p.fields || {}) };
        if (p.gps) {
          const g = await gpsNow();
          if (g) { fields.lat = g.lat; fields.lng = g.lng; if (!fields.address) fields.address = `${g.lat.toFixed(5)}, ${g.lng.toFixed(5)}`; }
        }
        const res = await api.create(p.module, fields);
        const id = (res && (res.id || (res.record && res.record.id))) || "";
        label = `✓ ${p.title || "Entry"} saved${id ? " (#" + id + ")" : ""}.`;
      }
      const r = p.reminder;
      if (r && r.date && typeof window !== "undefined" && typeof window.ebScheduleReminder === "function") {
        try { window.ebScheduleReminder(r.title, r.date, r.note, r.time, r.kind); } catch {}
      }
      for (const n of (p.notify || [])) {
        try { await api.notify({ ...n, createdAt: new Date().toLocaleString("en-IN"), at: new Date().toISOString() }); } catch {}
      }
      if (r && r.date) label += ` Added to calendar for ${r.date}${r.time ? " " + r.time : ""}.`;
      setMsgs((m) => [...m, { role: "note", text: label }]);
      if (agentRef.current) speak(label);
      setPending(null);
    } catch (e) {
      setMsgs((m) => [...m, { role: "note", text: "Could not save: " + (e.message || "error") }]);
    }
    setBusy(false);
    if (agentRef.current) setTimeout(armMic, 700);
  }

  async function nativeMic(P) {
    if (listening) { try { await P.stop(); } catch {} setListening(false); return; }
    try {
      const av = await P.available().catch(() => ({ available: true }));
      if (av && av.available === false) { setMsgs((m) => [...m, { role: "note", text: "Voice input isn't available on this phone — please install/enable Google voice typing, or type instead." }]); return; }
      let perm = await P.checkPermissions().catch(() => null);
      if (!perm || perm.speechRecognition !== "granted") perm = await P.requestPermissions().catch(() => null);
      if (!perm || perm.speechRecognition !== "granted") { setMsgs((m) => [...m, { role: "note", text: "Please allow the microphone for Eurobond CRM to talk to Chitra." }]); return; }
      setListening(true);
      const res = await P.start({ language: lang, maxResults: 1, prompt: "Speak to Chitra…", partialResults: false, popup: false });
      setListening(false);
      const said = res && Array.isArray(res.matches) ? res.matches[0] : "";
      if (said) send(said, true);
      else if (agentRef.current && !pendingRef.current) setTimeout(armMic, 700);
    } catch { setListening(false); if (agentRef.current && !pendingRef.current) setTimeout(armMic, 1200); }
  }

  function toggleMic() {
    stopSpeaking();                       // tapping the mic silences the current reply at once
    const P = capPlug("SpeechRecognition");
    if (P) { nativeMic(P); return; }
    if (!SR) { setMsgs((m) => [...m, { role: "note", text: "Voice input isn't available on this device — you can type instead." }]); return; }
    if (listening) { try { recRef.current && recRef.current.stop(); } catch {} return; }
    try {
      const rec = new SR();
      recRef.current = rec;
      rec.lang = lang; rec.interimResults = false; rec.maxAlternatives = 1;
      rec.onstart = () => setListening(true);
      rec.onerror = () => setListening(false);
      rec.onend = () => setListening(false);
      rec.onresult = (e) => {
        const said = e.results[0][0].transcript;
        setListening(false);
        if (said) send(said, true);     // you stop speaking -> it sends automatically
      };
      rec.start();
    } catch { setListening(false); }
  }

  const mdClean = (t) => String(t)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 — $2")   // [Video](url) → Video — url
    .replace(/^\s*[*-]\s+/gm, "• ")          // markdown bullets → •
    .replace(/^\s*#{1,6}\s*/gm, "")          // headings
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/[*`#>~]/g, "")
    .trim();
  /* links in a reply (videos, catalogues from Resources & Links) are tappable —
     opened the same way the Resources screen opens them */
  const openLink = (u) => { try { window.open(u, "_blank"); } catch {} };
  const withLinks = (t) => String(t).split(/(https?:\/\/[^\s<>()"']+)/g).map((part, k) =>
    /^https?:\/\//.test(part)
      ? <a key={k} href={part.replace(/[.,;:!?)\]]+$/, "")} onClick={(e) => { e.preventDefault(); openLink(part.replace(/[.,;:!?)\]]+$/, "")); }}
          style={{ color: accent, fontWeight: 700, wordBreak: "break-all", textDecoration: "underline" }}>{part}</a>
      : part);
  const prettyFields = (f) => Object.entries(f || {}).filter(([, v]) => v !== "" && v != null)
    .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`);

  /* ----- styles ----- */
  const fab = { position: "fixed", left: pos ? pos.x : 14, top: pos ? pos.y : undefined, width: FABSZ, height: FABSZ, background: "transparent", border: "none", cursor: "grab", touchAction: "none", zIndex: 9998, padding: 0, filter: "drop-shadow(0 6px 14px rgba(70,40,170,.35))" };
  /* APP: full screen, but it stops just above the bottom Home / Attendance /
     Target / Profile bar so that bar stays visible and tappable underneath.
     ADMIN: a tall panel down the right edge. */
  const panel = surface === "app"
    ? { position: "fixed", top: "18vh", left: 0, right: 0, bottom: "var(--f-nav-total, 56px)", background: "#fff", display: "flex", flexDirection: "column", overflow: "hidden", zIndex: 9997, borderTopLeftRadius: 18, borderTopRightRadius: 18, boxShadow: "0 -10px 44px rgba(10,16,40,.3)" }
    : { position: "fixed", top: 0, right: 0, bottom: 0, width: "min(440px, 100vw)", background: "#fff", display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: "-10px 0 48px rgba(10,16,40,.28)", zIndex: 9997 };
  /* tap outside the sheet to close — in the app this strip never covers the
     bottom Home/Attendance/Target/Profile bar, so that stays live. */
  const backdrop = surface === "app"
    ? { position: "fixed", top: 0, left: 0, right: 0, bottom: "var(--f-nav-total, 56px)", background: "rgba(10,16,40,.18)", zIndex: 9996 }
    : { position: "fixed", inset: 0, background: "rgba(10,16,40,.25)", zIndex: 9996 };
  const agentBar = { position: "fixed", left: "50%", transform: "translateX(-50%)", bottom: surface === "app" ? "calc(var(--f-nav-total, 56px) + 10px)" : 16, width: "min(440px, calc(100vw - 20px))", background: accent, color: "#fff", display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", borderRadius: 16, boxShadow: "0 10px 34px rgba(10,16,40,.4)", zIndex: 9998 };
  const hBtn = { background: "rgba(255,255,255,.14)", border: "none", color: "#fff", cursor: "pointer", width: 30, height: 30, borderRadius: 8, display: "grid", placeItems: "center", flexShrink: 0 };
  const head = { background: accent, color: "#fff", padding: "11px 12px", display: "flex", alignItems: "center", gap: 7 };
  const body = { flex: 1, overflowY: "auto", padding: 14, background: "#f6f8fd", display: "flex", flexDirection: "column", gap: 10 };
  /* per-message actions (copy / read aloud / reactions / regenerate / edit) */
  const copyMsg = (text, i) => { try { navigator.clipboard.writeText(text || ""); setCopiedI(i); setTimeout(() => setCopiedI((c) => (c === i ? null : c)), 1200); } catch {} };

  /* render a report CARD to a real PNG (html2canvas) and share / download it —
     this is the "real photo" of the weekly report */
  const [savingI, setSavingI] = useState(null);
  async function saveCardImage(i) {
    const el = document.getElementById("eb-rpt-" + i);
    if (!el) return;
    setSavingI(i);
    try {
      const html2canvas = (await import("html2canvas")).default;
      const canvas = await html2canvas(el, { backgroundColor: "#ffffff", scale: 2, useCORS: true });
      await new Promise((resolve) => canvas.toBlob(async (blob) => {
        if (blob) {
          const file = new File([blob], "weekly-report.png", { type: "image/png" });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            try { await navigator.share({ files: [file], title: "Weekly Report" }); resolve(); return; } catch {}
          }
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a"); a.href = url; a.download = "weekly-report.png"; a.click();
          setTimeout(() => URL.revokeObjectURL(url), 2000);
        }
        resolve();
      }, "image/png"));
    } catch (e) { /* ignore */ }
    setSavingI(null);
  }
  const regen = (i) => { let j = i - 1; while (j >= 0 && msgs[j].role !== "user") j--; if (j >= 0 && !busy) send(msgs[j].text); };
  const actBtn = { background: "none", border: "none", cursor: "pointer", fontSize: 14, lineHeight: 1, padding: "2px 5px", borderRadius: 6, color: "#8a93a6" };
  const msgActBar = { display: "flex", gap: 2, marginTop: 3, padding: "0 2px" };

  const bubbleU = { alignSelf: "flex-end", background: accent, color: "#fff", padding: "8px 12px", borderRadius: "14px 14px 3px 14px", maxWidth: "82%", fontSize: 14, lineHeight: 1.45, whiteSpace: "pre-wrap" };
  const bubbleM = { alignSelf: "flex-start", background: "#fff", color: "#1a2236", padding: "8px 12px", borderRadius: "14px 14px 14px 3px", maxWidth: "82%", fontSize: 14, lineHeight: 1.45, whiteSpace: "pre-wrap", boxShadow: "0 1px 4px rgba(20,25,60,.08)" };
  const note = { alignSelf: "center", background: "#e8f0ff", color: "#1b3a8f", padding: "5px 12px", borderRadius: 20, fontSize: 12.5, fontWeight: 600 };
  const foot = { borderTop: "1px solid #e6e9f2", padding: 10, display: "flex", gap: 8, alignItems: "center", background: "#fff" };
  const iconBtn = (on) => ({ width: 38, height: 38, borderRadius: "50%", border: "none", cursor: "pointer", background: on ? accent : "#eef1f8", color: on ? "#fff" : "#44506a", display: "grid", placeItems: "center", fontSize: 17, flexShrink: 0 });

  return (
    <>
      <style>{`@keyframes eubotwave{0%,100%{height:5px}50%{height:18px}}@keyframes eubotspin{to{transform:rotate(360deg)}}@keyframes eubotpulse{from{transform:scale(.96)}to{transform:scale(1.05)}}@media (prefers-reduced-motion:reduce){[style*="eubotspin"],[style*="eubotpulse"]{animation:none!important}}.euva-sign{font-weight:800;font-size:13.5px;letter-spacing:.3px;background:linear-gradient(90deg,#1b3a8f,#6c5ce7,#00b894,#1b3a8f);background-size:300% 100%;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;color:transparent;animation:euvashine 6s linear infinite}@keyframes euvashine{to{background-position:300% 0}}@keyframes eubotdot{0%,100%{transform:translateY(0);opacity:.45}50%{transform:translateY(-6px);opacity:1}}`}</style>
      {!open && pos && !agent && (
        <button style={fab} data-euva="1" title="Chitra — drag to move, tap to chat" aria-label="Chitra" onPointerDown={onFabDown}>
          <EubotIcon size={FABSZ} />
        </button>
      )}
      {open && (
        <>
          <div style={backdrop} onClick={() => { setOpen(false); stopSpeaking(); }} />
          <div style={panel} data-euva="1">
            <div style={head}>
              <EubotIcon size={36} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 16, letterSpacing: .5 }}>Chitra</div>
                <div style={{ fontSize: 11, opacity: .85 }}>{name ? "Hi " + name.split(" ")[0] + " · " : ""}ask or speak</div>
              </div>
              <select value={lang} onChange={(e) => setLang(e.target.value)} title="Speaking language (for the mic)"
                style={{ background: "rgba(255,255,255,.14)", color: "#fff", border: "none", borderRadius: 8, fontSize: 12, padding: "4px 4px", maxWidth: 72 }}>
                {LANGS.map((l) => <option key={l.code} value={l.code} style={{ color: "#1a2236" }}>{l.label}</option>)}
              </select>
              <button style={hBtn} title="New chat" onClick={newChat}>{Icon.newchat("#fff")}</button>
              <button style={hBtn} title="Recent chats" onClick={() => setShowHist((v) => !v)}>{Icon.hist("#fff")}</button>
              <button style={hBtn} title="Close (your chat is kept)" onClick={() => { setOpen(false); stopSpeaking(); }}>{Icon.close("#fff")}</button>
            </div>

            {showHist && (
              <div style={{ position: "absolute", top: 62, left: 0, right: 0, bottom: 0, background: "#f6f8fd", overflowY: "auto", padding: 12, zIndex: 5 }}>
                <div style={{ fontWeight: 800, color: "#2a3450", fontSize: 13, margin: "2px 4px 10px" }}>Recent chats · last 7 days</div>
                {chats.length === 0 && <div style={{ color: "#8b93a7", fontSize: 13, textAlign: "center", padding: 24 }}>No saved chats yet.</div>}
                {chats.map((c) => (
                  <button key={c.id} onClick={() => openChat(c)} style={{ display: "block", width: "100%", textAlign: "left", border: "1px solid #e2e7f3", background: c.id === activeId ? "#eef3ff" : "#fff", borderRadius: 10, padding: "9px 12px", marginBottom: 8, cursor: "pointer" }}>
                    <div style={{ fontWeight: 700, fontSize: 13, color: "#2a3450", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{c.title}</div>
                    <div style={{ fontSize: 11, color: "#8b93a7" }}>{new Date(c.at).toLocaleString("en-IN")}</div>
                  </button>
                ))}
                <div style={{ fontSize: 11, color: "#9aa3bd", textAlign: "center", marginTop: 8 }}>Chats older than 7 days are cleared on this phone.</div>
              </div>
            )}

            <div style={body} ref={listRef}>
              {msgs.length === 0 && (
                <div style={{ color: "#6b7694", fontSize: 13.5, textAlign: "center", margin: "auto", padding: 16, lineHeight: 1.6 }}>
                  <div style={{ marginBottom: 10 }}><EubotIcon size={80} /></div>
                  <div style={{ fontWeight: 800, color: "#2a3450", fontSize: 16, marginBottom: 10 }}>Meet Chitra</div>
                  Ask me anything, in any language — I can find, calculate, explain any screen, give product &amp; contact details, and make entries for you.<br />
                  <span style={{ fontSize: 12, opacity: .8 }}>Tap the mic to talk.</span>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, justifyContent: "center", marginTop: 14 }}>
                    {(isAdminUser ? SUGGEST_ADMIN : SUGGEST_APP).map((s) => (
                      <button key={s} onClick={() => send(s)}
                        style={{ border: "1px solid #d6dcf0", background: "#fff", color: "#2a3450", borderRadius: 16, padding: "6px 11px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>{s}</button>
                    ))}
                  </div>
                </div>
              )}
              {msgs.map((m, i) => (
                m.role === "note"
                  ? <div key={i} style={note}>{m.text}</div>
                  : (
                    <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: m.role === "user" ? "flex-end" : "flex-start", maxWidth: "100%" }}>
                      {m.html
                        ? <div id={`eb-rpt-${i}`} style={{ alignSelf: "flex-start", background: "#fff", border: "1px solid #e6e9f2", borderRadius: 14, padding: 14, maxWidth: "94%", boxShadow: "0 2px 12px rgba(20,25,60,.10)" }} dangerouslySetInnerHTML={{ __html: m.html }} />
                        : <div style={m.role === "user" ? bubbleU : bubbleM}>{m.role === "model" ? withLinks(mdClean(m.text)) : m.text}</div>}
                      {m.html && (
                        <button onClick={() => saveCardImage(i)} disabled={savingI === i}
                          style={{ alignSelf: "flex-start", marginTop: 6, border: "none", borderRadius: 999, padding: "7px 14px", background: accent, color: "#fff", fontWeight: 800, fontSize: 12.5, cursor: "pointer" }}>
                          {savingI === i ? "Saving…" : "📸 Save as image"}
                        </button>
                      )}
                      {m.role === "model" ? (
                        <div style={msgActBar}>
                          <button style={actBtn} title="Copy" onClick={() => copyMsg(m.text, i)}>{copiedI === i ? "✓" : "⧉"}</button>
                          {(canTTS || capPlug("TextToSpeech")) && <button style={actBtn} title="Read aloud" onClick={() => speak(m.text, true)}>🔊</button>}
                          <button style={actBtn} title="Regenerate" onClick={() => regen(i)}>↻</button>
                        </div>
                      ) : (
                        <div style={msgActBar}>
                          <button style={actBtn} title="Edit" onClick={() => setInput(m.text)}>✎</button>
                          <button style={actBtn} title="Copy" onClick={() => copyMsg(m.text, i)}>{copiedI === i ? "✓" : "⧉"}</button>
                          <button style={actBtn} title="Ask again" onClick={() => !busy && send(m.text)}>↻</button>
                        </div>
                      )}
                    </div>
                  )
              ))}

              {pending && (
                <div style={{ alignSelf: "flex-start", background: "#fff", border: "1.5px solid " + accent, borderRadius: 12, padding: 12, maxWidth: "92%", boxShadow: "0 2px 10px rgba(20,25,60,.1)" }}>
                  <div style={{ fontWeight: 800, fontSize: 13, color: pending.type === "delete" ? "#c0392b" : accent, marginBottom: 6 }}>{pending.title || ("New " + pending.module)}{pending.type === "delete" ? " — tap Delete to remove" : " — confirm to save"}</div>
                  <div style={{ fontSize: 12.5, color: "#33415c", lineHeight: 1.6 }}>
                    {Array.isArray(pending.preview)
                      ? pending.preview.filter(([, v]) => v !== "" && v != null).map(([k, v], j) => (
                          <div key={j} style={{ display: "flex", gap: 8 }}><span style={{ color: "#7a8399", minWidth: 86 }}>{k}</span><b style={{ fontWeight: 600 }}>{String(v)}</b></div>))
                      : prettyFields(pending.fields).map((l, j) => <div key={j}>• {l}</div>)}
                  </div>
                  {pending.type === "reminder" && (() => {
                    /* a personal reminder (act=remind) goes to ME; a mail/whatsapp/task
                       goes to the RESOLVED recipient — so show that person's contact,
                       not the setter's, and never warn "your profile" for someone else. */
                    const isPersonal = !pending.act || pending.act === "remind";
                    const remEmail = isPersonal
                      ? (pending.toEmail || pending.byEmail || (auth.user && auth.user.email) || "")
                      : (pending.toEmail || "");
                    const remMobile = isPersonal
                      ? (pending.toMobile || pending.byMobile || (auth.user && auth.user.mobile) || "")
                      : (pending.toMobile || "");
                    const toWho = (!isPersonal && pending.toName) ? pending.toName : "";
                    const noMailMsg = isPersonal
                      ? "No email on your profile — add it, else mail won't reach you."
                      : "No email for " + (toWho || "this person") + " — add it in their profile.";
                    const noWaMsg = isPersonal
                      ? "No mobile on your profile — add it, else WhatsApp won't reach you."
                      : "No mobile for " + (toWho || "this person") + " — add it in their profile.";
                    const chBtn = (k, icon, lbl) => (
                      <button key={k} onClick={() => setRemCh((c) => ({ ...c, [k]: !c[k] }))}
                        style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5, padding: "7px 0", borderRadius: 9, border: "1.5px solid " + (remCh[k] ? accent : "#d4d9e6"), background: remCh[k] ? accent : "#fff", color: remCh[k] ? "#fff" : "#55607a", fontWeight: 700, fontSize: 11.5, cursor: "pointer" }}>
                        {icon}<span>{lbl}</span>{remCh[k] ? " ✓" : ""}
                      </button>
                    );
                    return (
                      <div style={{ marginTop: 10 }}>
                        <div style={{ fontSize: 11.5, color: "#7a8399", marginBottom: 5 }}>{isPersonal ? "Send me this via" : ("Send " + (toWho || "them") + " this via")} — tap to pick (more than one allowed):</div>
                        <div style={{ display: "flex", gap: 6 }}>
                          {chBtn("chitra", <EubotIcon size={15} />, "Chitra")}
                          {chBtn("mail", <MailIcon size={15} color={remCh.mail ? "#fff" : "#55607a"} />, "Mail")}
                          {chBtn("whatsapp", <WhatsAppIcon size={15} color={remCh.whatsapp ? "#fff" : "#25D366"} />, "WhatsApp")}
                        </div>
                        {/* show exactly where it will go, so you confirm the real id */}
                        {(remCh.mail || remCh.whatsapp) && (
                          <div style={{ marginTop: 7, fontSize: 11.5, lineHeight: 1.7 }}>
                            {remCh.mail && (remEmail
                              ? <div style={{ color: "#33415c" }}><MailIcon size={12} color="#55607a" /> Mail → <b>{remEmail}</b></div>
                              : <div style={{ color: "#c0392b" }}><MailIcon size={12} color="#c0392b" /> {noMailMsg}</div>)}
                            {remCh.whatsapp && (remMobile
                              ? <div style={{ color: "#33415c" }}><WhatsAppIcon size={12} color="#25D366" /> WhatsApp → <b>{remMobile}</b></div>
                              : <div style={{ color: "#c0392b" }}><WhatsAppIcon size={12} color="#c0392b" /> {noWaMsg}</div>)}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    <button disabled={busy} onClick={confirmEntry} style={{ flex: 1, padding: "8px 0", borderRadius: 9, border: "none", background: pending.type === "delete" ? "#c0392b" : accent, color: "#fff", fontWeight: 700, cursor: "pointer" }}>{pending.type === "delete" ? "🗑 Delete" : "✓ Confirm & Save"}</button>
                    <button disabled={busy} onClick={() => setPending(null)} style={{ padding: "8px 14px", borderRadius: 9, border: "1px solid #d4d9e6", background: "#fff", color: "#55607a", fontWeight: 700, cursor: "pointer" }}>Cancel</button>
                  </div>
                </div>
              )}

              {busy && <div style={{ ...bubbleM, display: "inline-flex", alignItems: "center", gap: 5, padding: "12px 14px" }}><span style={{ width: 7, height: 7, borderRadius: "50%", background: "#9aa3bd", animation: "eubotdot 1s ease-in-out 0s infinite" }} /><span style={{ width: 7, height: 7, borderRadius: "50%", background: "#9aa3bd", animation: "eubotdot 1s ease-in-out .15s infinite" }} /><span style={{ width: 7, height: 7, borderRadius: "50%", background: "#9aa3bd", animation: "eubotdot 1s ease-in-out .3s infinite" }} /></div>}
            </div>

            <div style={foot}>
              {/* voice-reply on/off */}
              <button style={iconBtn(voiceOut)} title={voiceOut ? "Voice replies: ON" : "Voice replies: OFF"} onClick={() => { setVoiceOut((v) => !v); stopSpeaking(); }}>{Icon.speaker(voiceOut ? "#fff" : "#44506a")}</button>
              {listening ? (
                <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 10, padding: "0 14px", color: accent, fontWeight: 700, fontSize: 13 }}>
                  <Waveform color={accent} /> Listening…
                </div>
              ) : (
                <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && input.trim()) send(); }}
                  placeholder="Ask Chitra anything…" disabled={busy}
                  style={{ flex: 1, border: "none", background: "#eef1f8", borderRadius: 999, padding: "11px 16px", fontSize: 14, outline: "none" }} />
              )}
              {/* ONE action button — Speak when empty, Send when typing, Stop while listening */}
              {listening ? (
                <button style={{ display: "inline-flex", alignItems: "center", gap: 6, border: "none", borderRadius: 999, padding: "10px 15px", background: "#e8422e", color: "#fff", fontWeight: 800, fontSize: 13, cursor: "pointer", flex: "0 0 auto" }} title="Stop" onClick={toggleMic}>{Icon.stop("#fff")} Stop</button>
              ) : input.trim() ? (
                <button style={{ width: 44, height: 44, borderRadius: "50%", border: "none", background: accent, color: "#fff", display: "grid", placeItems: "center", cursor: "pointer", flex: "0 0 auto" }} title="Send" disabled={busy} onClick={() => send()}>{Icon.send("#fff")}</button>
              ) : (
                <button style={{ display: "inline-flex", alignItems: "center", gap: 6, border: "none", borderRadius: 999, padding: "10px 15px", background: accent, color: "#fff", fontWeight: 800, fontSize: 13, cursor: "pointer", flex: "0 0 auto" }} title="Speak" onClick={toggleMic}>{Icon.mic("#fff")} Speak</button>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
