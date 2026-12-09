/* Month calendar of upcoming customer meetings (from "Next Meeting Date"). */
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, auth } from "../lib/api.js";
import ScreenHead from "../components/ScreenHead.jsx";

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/* Each state a clearly different colour. Only Leave and Absent share the same
   red (as asked); everything else is distinct so a glance tells them apart.
   MEET (customer meetings / appointments) has its own pink. */
const CODE_STYLE = {
  P:    { bg: "#e4f7ea", color: "#1f7a44", label: "Present" },     // green (light)
  T:    { bg: "#e5ecff", color: "#2f4ad0", label: "Tour" },        // blue  (light)
  WFH:  { bg: "#fff2d2", color: "#9a6b00", label: "WFH" },         // amber (kept for tinting, not in legend)
  L:    { bg: "#fde3e3", color: "#c62828", label: "Leave" },       // red   (light)
  A:    { bg: "#fde3e3", color: "#c62828", label: "Absent" },      // red (same as Leave)
  S:    { bg: "#e9edf3", color: "#5f6b7a", label: "Weekly Off" },  // grey  (light)
  /* Holiday and Meetings use DARK solid fills with white text, so they stand
     out strongly from the light attendance tints. */
  HO:   { bg: "#5b1a8a", color: "#ffffff", dark: true, label: "Holiday" },   // deep purple
  MEET: { bg: "#9c1549", color: "#ffffff", dot: "#9c1549", dark: true, label: "Meetings" }, // deep magenta
};

/* an appointment may be saved as 2026-09-25 or 25-09-2026 depending on where it
   was entered; the calendar groups by YYYY-MM-DD, so normalise first */
function toIso(v) {
  const t = String(v || "").trim();
  if (!t) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? "20" + m[3] : m[3];
    return `${y}-${String(m[2]).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`;
  }
  const d = new Date(t);
  if (isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function MeetingCalendar() {
  const nav = useNavigate();
  const [cur, setCur] = useState(() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d; });
  const [rows, setRows] = useState([]);
  const [pick, setPick] = useState(() => {
    const x = new Date();
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  });
  const [loading, setLoading] = useState(true);
  /* my attendance status per day of the visible month (#7) */
  const [attByDay, setAttByDay] = useState({});
  /* false until the month's attendance colours are worked out, so the grid can
     show a skeleton and then appear already coloured (no 2-second flash of a
     plain calendar that then fills in) */
  const [attReady, setAttReady] = useState(false);
  useEffect(() => {
    setAttReady(false);
    const y = cur.getFullYear(), m = cur.getMonth();
    const mm = String(m + 1).padStart(2, "0");
    const dim = new Date(y, m + 1, 0).getDate();
    const from = `${y}-${mm}-01`, to = `${y}-${mm}-${String(dim).padStart(2, "0")}`;
    const me = auth.user || {};
    let cancelled = false;
    (async () => {
      try {
        const [att, lv, hol] = await Promise.all([
          api.attList(from, to).catch(() => ({ sessions: [] })),
          api.list("leave", false).catch(() => ({ records: [] })),
          api.holidaysAll().catch(() => ({ holidays: [] })),
        ]);
        const sess = {};
        (att.sessions || []).filter((s) => s.user_id === me.id || s.name === me.name).forEach((s) => { sess[s.work_date] = s; });
        const leaveDays = {};
        (lv.records || []).map((r) => (r.data ? { ...r.data } : r)).forEach((l) => {
          if ((l.status || "").toLowerCase() !== "approved") return;
          const who = l.createdBy || l.appliedBy || l.user || "";
          if (who !== me.name && who !== me.code) return;
          const a = new Date(l.from), b = new Date(l.to || l.from);
          for (let d = new Date(a); d <= b; d.setDate(d.getDate() + 1)) leaveDays[d.toISOString().slice(0, 10)] = true;
        });
        const myStates = [me.state, ...String(me.states || "").split(",")].map((x) => String(x || "").trim().toLowerCase()).filter(Boolean);
        const holDays = {};
        (hol.holidays || []).forEach((h) => {
          const hs = String(h.state || "").trim().toLowerCase();
          if (hs && myStates.length && !myStates.includes(hs)) return;
          const k = toIso(h.date || h.day); if (k) holDays[k] = true;
        });
        const off = (me.weekly_off || "Sunday").slice(0, 3).toLowerCase();
        const todayStr = new Date().toLocaleDateString("en-CA");
        const map = {};
        for (let dd = 1; dd <= dim; dd++) {
          const ds = `${y}-${mm}-${String(dd).padStart(2, "0")}`;
          const s = sess[ds];
          let code = "";
          if (s) {
            if (s.marked_absent) code = "A";
            else { const vt = (s.visit_type || "").toLowerCase(); code = vt === "wfh" ? "WFH" : (vt === "exstation" || vt === "outstation") ? "T" : "P"; }
          } else if (leaveDays[ds]) code = "L";
          else if (holDays[ds]) code = "HO";
          else {
            const dayName = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(y, m, dd).getDay()];
            if (dayName === off) code = "S";
            else if (ds < todayStr) code = "A";
          }
          if (code) map[ds] = code;
        }
        if (!cancelled) { setAttByDay(map); setAttReady(true); }
      } catch { if (!cancelled) { setAttByDay({}); setAttReady(true); } }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur]);

  const loadMeetings = () => {
    Promise.all([
      api.customers("", true).catch(() => ({ customers: [] })),
      api.list("biltrax", false).catch(() => ({ records: [] })),
      api.list("enquiry", false).catch(() => ({ records: [] })),
      api.list("task", false, { slim: true }).catch(() => ({ records: [] })),
      api.holidaysAll().catch(() => ({ holidays: [] })),   // #11 — holidays on the calendar, state-wise
      api.list("reminder", false).catch(() => ({ records: [] })),   // Chitra reminders on the calendar
    ])
      .then(([c, b, e, t, hol, rm]) => {
        const me = (auth.user || {}).name;
        /* Biltrax appointments show here too, alongside customer meetings */
        const appts = (b.records || [])
          .map((r) => ({ _id: r.id, ...r.data }))
          .filter((r) => r.biltraxType === "Appointment" && r.appointmentDate)
          .filter((r) => !me || r.assignPerson === me || r.createdBy === me || r.hod === me)
          .map((r) => ({
            name: r.projectName || "Biltrax project",
            contactName: r.professional1 || "",
            mobile: (String(r.professional1 || "").match(/\d{10}/) || [""])[0],
            place: r.landmark || r.address || "",
            nextMeetingDate: toIso(r.appointmentDate),
            nextMeetingTime: r.appointmentTime || "",
            nextMeetingRemark: r.latestSubStatus || "",
            isBiltrax: true,
          }));
        /* Biltrax call-backs and visits planned from a follow-up remark */
        const bfu = (b.records || [])
          .map((r) => ({ _id: r.id, ...r.data }))
          .filter((r) => r.nextFollowDate && String(r.status || "").toLowerCase() !== "win")
          .filter((r) => !me || r.assignPerson === me || r.createdBy === me)
          .map((r) => ({
            name: r.projectName || "Biltrax project",
            contactName: r.professional1 || "",
            mobile: (String(r.professional1 || "").match(/\d{10}/) || [""])[0],
            place: r.landmark || r.address || "",
            nextMeetingDate: toIso(r.nextFollowDate),
            nextMeetingTime: r.nextFollowTime || "",
            nextMeetingRemark: `${r.nextFollowType || "Call"} · ${r.nextFollowNote || r.lastRemark || ""}`,
            isBiltrax: true,
          }));
        /* enquiry call-backs and visits planned from a remark */
        const enq = (e.records || [])
          .map((r) => ({ _id: r.id, ...r.data }))
          .filter((r) => r.nextFollowDate && (!me || r.assignedTo === me || r.passto === me))
          .filter((r) => !["win", "spam"].includes(String(r.status || "").toLowerCase()))
          .map((r) => ({
            name: r.company || r.customer || "Enquiry",
            contactName: r.contactPerson || "",
            mobile: r.contact || r.phone || "",
            place: r.area || r.city || "",
            nextMeetingDate: toIso(r.nextFollowDate),
            nextMeetingTime: r.nextFollowTime || "",
            nextMeetingRemark: `${r.nextFollowType || "Call"} · ${r.lastRemark || ""}`,
            isEnquiry: true,
          }));
        /* #10 — Exhibition enquiry appointments (admin/app lo petti appointment
           date/time ivvagaaney) ikkada appointment laaga kanipistayi */
        const enqAppt = (e.records || [])
          .map((r) => ({ _id: r.id, ...r.data }))
          .filter((r) => String(r.leadSource || "").toLowerCase() === "exhibition" && r.appointmentDate)
          .filter((r) => !me || r.assignedTo === me || r.passto === me || r.createdBy === me)
          .filter((r) => !["win", "spam", "close"].includes(String(r.status || "").toLowerCase()))
          .map((r) => ({
            name: r.firm || r.company || r.customer || "Exhibition enquiry",
            contactName: r.contactPerson || r.customer || "",
            mobile: r.contact || r.phone || "",
            place: r.city || r.area || "",
            nextMeetingDate: toIso(r.appointmentDate),
            nextMeetingTime: r.appointmentTime || "",
            nextMeetingRemark: "Exhibition appointment",
            isEnquiry: true,
          }));
        /* #11 — holidays for THIS person's state(s) show on the calendar.
           The admin keeps the holiday master; only the ones for a state this
           person covers are shown (their own state + any extra ones). */
        const myStates = [
          (auth.user || {}).state,
          ...String((auth.user || {}).states || "").split(","),
        ].map((s) => String(s || "").trim().toLowerCase()).filter(Boolean);
        const holidays = (hol.holidays || [])
          .filter((h) => h && h.date && (!myStates.length || myStates.includes(String(h.state || "").trim().toLowerCase())))
          .map((h) => ({
            name: `🎉 ${h.holiday || "Holiday"}`,
            contactName: "",
            mobile: "",
            place: h.state || "",
            nextMeetingDate: toIso(h.date),
            nextMeetingTime: "",
            nextMeetingRemark: "Holiday",
            isHoliday: true,
          }));
        /* Tasks with a deadline belong on the calendar too.

           A task given to somebody for "tomorrow 8:00 AM" is an appointment
           with a piece of work, and it was the one thing with a time on it
           that this screen did not know about — so a day could look empty
           while three tasks were due on it. Anything already finished drops
           out; the day it lands on is the deadline's own day and time. */
        const tasks = (t.records || [])
          .map((r) => ({ _id: r.id, ...r.data }))
          .filter((r) => r.dueAt)
          .filter((r) => !/^(completed|close|closed|rejected)$/i.test(String(r.status || "")))
          .filter((r) => {
            if (!me) return true;
            const names = Array.isArray(r.assigneeList) && r.assigneeList.length
              ? r.assigneeList
              : String(r.assignee || r.assignedTo || "").split(",");
            return names.map((x) => String(x).trim().toLowerCase()).includes(String(me).toLowerCase())
              || r.createdBy === me;
          })
          .map((r) => {
            const d = new Date(r.dueAt);
            const two = (n) => String(n).padStart(2, "0");
            return {
              name: r.title || r.task || "Task",
              contactName: r.assignee || r.assignedTo || "",
              mobile: "",
              place: r.priority ? `${r.priority} priority` : "",
              nextMeetingDate: isNaN(d) ? "" : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`,
              nextMeetingTime: isNaN(d) ? "" : `${two(d.getHours())}:${two(d.getMinutes())}`,
              nextMeetingRemark: `Task due · ${r.createdBy ? "from " + r.createdBy : ""}`.trim(),
              isTask: true,
              taskId: r._id,
            };
          })
          .filter((x) => x.nextMeetingDate);
        /* Chitra reminders — show on their due date */
        const reminders = (rm.records || [])
          .map((r) => ({ _id: r.id, ...r.data }))
          .filter((r) => r.dueAt && (!me || r.to === me || r.createdBy === me))
          .map((r) => {
            const d = new Date(r.dueAt);
            const two = (n) => String(n).padStart(2, "0");
            return {
              name: `⏰ ${r.what || "Reminder"}`,
              contactName: "", mobile: "", place: "",
              nextMeetingDate: isNaN(d) ? toIso(String(r.dueAt).slice(0, 10)) : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`,
              nextMeetingTime: isNaN(d) ? "" : `${two(d.getHours())}:${two(d.getMinutes())}`,
              nextMeetingRemark: "Chitra reminder",
              isReminder: true,
            };
          })
          .filter((x) => x.nextMeetingDate);
        setRows([...(c.customers || []), ...appts, ...bfu, ...enq, ...enqAppt, ...holidays, ...tasks, ...reminders]);
      })
      .finally(() => setLoading(false));
  };
  useEffect(() => { loadMeetings(); /* eslint-disable-next-line */ }, []);
  /* Refresh brings the calendar back with it */
  useEffect(() => {
    const h = () => { setLoading(true); loadMeetings(); };
    window.addEventListener("eb-app-resumed", h);
    return () => window.removeEventListener("eb-app-resumed", h);
    // eslint-disable-next-line
  }, []);

  /* today's date as it reads on the phone (toISOString() would give UTC, which
     is a day behind in India during the early hours) */
  const todayLocal = (() => {
    const x = new Date();
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  })();

  /* Group meetings by date, keeping only what is still ahead. A day that has
     gone by drops out, and so does a meeting earlier today whose time has
     already passed — it was still listed in full, which made the screen
     disagree with the count on the home page. A meeting with no time on it
     stays until that day is over. */
  const byDate = useMemo(() => {
    const now = Date.now();
    const m = {};
    rows.forEach((r) => {
      const key = toIso(r.nextMeetingDate || r.next_meeting || "");
      if (!key || key < todayLocal) return;
      if (key === todayLocal) {
        const time = String(r.nextMeetingTime || "").trim();
        if (/^\d{1,2}:\d{2}/.test(time)) {
          const when = new Date(`${key}T${time.slice(0, 5)}:00`);
          if (!isNaN(when.getTime()) && when.getTime() < now) return;
        }
      }
      (m[key] = m[key] || []).push(r);
    });
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  const year = cur.getFullYear(), month = cur.getMonth();
  const first = new Date(year, month, 1);
  const startPad = (first.getDay() + 6) % 7;                 // Monday-first
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = [...Array(startPad).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  const iso = (d) => `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const todayIso = todayLocal;
  /* earliest meeting first; those without a time go last */
  const dayList = (byDate[pick] || []).slice().sort((a, b) =>
    String(a.nextMeetingTime || "99:99").localeCompare(String(b.nextMeetingTime || "99:99")));
  const fmtPick = (() => {
    const d = new Date(pick);
    return isNaN(d.getTime()) ? pick : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  })();

  return (
    <>
      <ScreenHead title="Meeting Calendar" />
      <div className="f-form" style={{ paddingBottom: 120 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <button onClick={() => setCur(new Date(year, month - 1, 1))} style={navBtn}>‹</button>
          <div style={{ flex: 1, textAlign: "center", fontWeight: 800, fontSize: 14.5 }}>
            {cur.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}
          </div>
          <button onClick={() => setCur(new Date(year, month + 1, 1))} style={navBtn}>›</button>
        </div>

        <div style={{ background: "#fff", borderRadius: 14, padding: 12, boxShadow: "var(--shadow)", marginBottom: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 4, marginBottom: 6 }}>
            {DOW.map((d) => <div key={d} style={{ textAlign: "center", fontSize: 10.5, fontWeight: 800, color: "var(--muted)" }}>{d}</div>)}
          </div>
          {/* until the attendance colours and meetings are both ready, show a
              skeleton grid — the real grid then appears already coloured */}
          {!(attReady && !loading) ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 4 }}>
              {Array.from({ length: 42 }).map((_, i) => (
                <div key={i} className="eb-skel" style={{ height: 40, borderRadius: 9, background: "#eef1f6" }} />
              ))}
            </div>
          ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 4 }}>
            {cells.map((d, i) => {
              if (!d) return <div key={i} />;
              const key = iso(d);
              const n = (byDate[key] || []).length;
              const isToday = key === todayIso, isPick = key === pick;
              const code = attByDay[key];
              const cs = code ? CODE_STYLE[code] : null;
              /* work out the cell's fill, text and whether it is a dark fill,
                 so the dot and code letter always sit on the right contrast */
              let bg, fg, dark;
              if (isPick) { bg = "var(--navy)"; fg = "#fff"; dark = true; }
              else if (isToday) { bg = "#e8f0ff"; fg = "var(--navy)"; dark = false; }
              else if (cs) { bg = cs.bg; fg = cs.color; dark = !!cs.dark; }
              else if (n) { bg = CODE_STYLE.MEET.bg; fg = "#fff"; dark = true; }
              else { bg = "#f7f9fc"; fg = "var(--navy)"; dark = false; }
              return (
                <div key={i} onClick={() => setPick(key)}
                  style={{
                    height: 40, borderRadius: 9, display: "flex", flexDirection: "column",
                    alignItems: "center", justifyContent: "center", cursor: "pointer", position: "relative",
                    background: bg, color: fg,
                    border: isToday && !isPick ? "1.5px solid #9dc0ff" : "1px solid transparent",
                    fontWeight: n || cs ? 800 : 600, fontSize: 12.5,
                  }}>
                  {d}
                  {/* attendance code (P/T/L/A…) top-right, like the admin sheet */}
                  {cs && !isPick && <span style={{ position: "absolute", top: 2, right: 3, fontSize: 8, fontWeight: 800, color: fg }}>{code}</span>}
                  {/* a meeting day always carries a dot — white on a dark fill, deep magenta on a light one */}
                  {n > 0 && <span style={{ position: "absolute", bottom: 4, width: 5, height: 5, borderRadius: 3, background: dark ? "#fff" : CODE_STYLE.MEET.dot }} />}
                </div>
              );
            })}
          </div>
          )}
          {/* attendance legend */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10, paddingTop: 10, borderTop: "1px solid #eef1f8" }}>
            {["P", "T", "L", "A", "HO", "S", "MEET"].map((c) => (
              <span key={c} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10.5, fontWeight: 700, color: "var(--muted)" }}>
                <span style={{ width: 11, height: 11, borderRadius: 3, background: CODE_STYLE[c].bg, border: `1px solid ${CODE_STYLE[c].color}` }} />
                {CODE_STYLE[c].label}
              </span>
            ))}
          </div>
        </div>

        <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 8 }}>
          {fmtPick} · {dayList.length} meeting{dayList.length === 1 ? "" : "s"}
        </div>

        {loading ? <div className="eb-loading"><div className="eb-spin" /></div>
        : dayList.length === 0 ? (
          <div style={{ background: "#fff", borderRadius: 12, padding: 20, textAlign: "center", color: "var(--muted)", fontSize: 13, boxShadow: "var(--shadow)" }}>
            No meetings on this day.
          </div>
        ) : dayList.map((c, i) => (
          <div key={i} style={{ background: "#fff", borderRadius: 12, padding: 13, marginBottom: 8, boxShadow: "var(--shadow)" }}>
            <div style={{ fontWeight: 800, fontSize: 13.5 }}>
              {c.name}
              {c.isBiltrax && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 800, background: "#fff4e5", color: "#ad6800", padding: "2px 7px", borderRadius: 999 }}>Biltrax</span>}
              {c.isEnquiry && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 800, background: "#f3efff", color: "#6c5ce7", padding: "2px 7px", borderRadius: 999 }}>Enquiry</span>}
              {c.isTask && <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 800, background: "#e8f1ff", color: "#1f5fa9", padding: "2px 7px", borderRadius: 999 }}>Task</span>}
            </div>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
              {[c.contactName, c.mobile, c.place].filter(Boolean).join(" · ")}
            </div>
            {c.nextMeetingTime ? (
              <div style={{ fontSize: 12, marginTop: 5, fontWeight: 800, color: "var(--navy)" }}>🕐 {(() => {
                const [h, m] = String(c.nextMeetingTime).split(":").map(Number);
                return isNaN(h) ? c.nextMeetingTime : `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
              })()}</div>
            ) : null}
            {c.nextMeetingRemark ? <div style={{ fontSize: 12, marginTop: 6, background: "#f4f7ff", padding: "7px 9px", borderRadius: 8 }}>📝 {c.nextMeetingRemark}</div> : null}
            {c.mobile ? <a href={`tel:${c.mobile}`} style={{ display: "inline-block", marginTop: 8, fontSize: 12, fontWeight: 700, color: "var(--accent)" }}>📞 Call</a> : null}
          </div>
        ))}
      </div>
    </>
  );
}

const navBtn = { width: 34, height: 34, borderRadius: 10, border: "1px solid #d7dcef", background: "#fff", fontSize: 18, cursor: "pointer", fontWeight: 800 };
