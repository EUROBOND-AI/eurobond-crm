import { auth } from "./api.js";

/* Role-based visibility for admin panel data.
   - Admin / System  → see everything
   - HOD             → see own + their team's records (incl. their Sub HODs' teams)
   - Sub HOD         → see own + directly-assigned team's records
   - Others (Sales/Specs Person, Sales Collection) → see only their own records
   `users` is the full user list (for resolving team membership).
   A record "belongs to" whoever is in its createdBy / by / user / createdById field. */
export function scopeRows(rows, users, ownerFields, opts = {}) {
  const u = auth.user || {};
  const role = String(u.role || "").toUpperCase();
  /* Admin, System, and the panel owner/bootstrap account always see all —
     the owner/bootstrap flags matter because that login's role may not be the
     literal "ADMIN" (otherwise their lists get silently scoped to their own
     team and other people's submissions never appear). */
  if (u.bootstrap || u.owner || role === "ADMIN" || role === "SYSTEM") return rows;

  const me = u.name;
  const all = users || [];

  const fields = ownerFields || ["createdBy", "by", "user", "createdByName", "salesPerson", "person"];
  const ownerOf = (r) => { for (const f of fields) { if (r[f]) return r[f]; } return ""; };

  /* Cross-team modules (Sales ⇄ Spec) name TWO people — the sender and the
     receiver. Matching only the creator hid a record from the OTHER side: a
     Sales-to-Spec row is created by a sales person, so its owner is never in a
     Specs HOD's team, and that HOD saw nothing even though it was sent to their
     specs team. With anyPeople, a row is in scope when ANY person on it
     (creator, salesPerson, specPerson, …) is in the team. */
  const anyPeople = !!opts.anyPeople;
  const matches = (r, who) => anyPeople
    ? recordPeople(r).some((p) => who.has(p))
    : who.has(ownerOf(r));

  if (/^HOD /.test(role)) {
    /* HOD → direct reports + reports under their Sub HODs */
    const subHods = all.filter((x) => x.manager === me && /^sub hod/i.test(x.role || "")).map((x) => x.name);
    const team = new Set(all.filter((x) => x.manager === me || subHods.includes(x.manager)).map((x) => x.name));
    team.add(me);
    return rows.filter((r) => matches(r, team));
  }

  if (/^SUB HOD /.test(role)) {
    const team = new Set(all.filter((x) => x.manager === me).map((x) => x.name));
    team.add(me);
    return rows.filter((r) => matches(r, team));
  }

  /* Everyone else → only their own records (or ones naming them, for cross-team) */
  const mine = new Set([me]);
  return rows.filter((r) => matches(r, mine));
}

/* The people this login is allowed to see — used by pages that list users
   (attendance, sheets, dashboards) rather than records. */
export function visibleUsers(users) {
  const u = auth.user || {};
  const role = String(u.role || "").toUpperCase();
  const all = users || [];
  if (u.bootstrap || u.owner || role === "ADMIN" || role === "SYSTEM") return all;
  const me = u.name;
  if (/^HOD /.test(role)) {
    const subHods = all.filter((x) => x.manager === me && /^sub hod/i.test(x.role || "")).map((x) => x.name);
    return all.filter((x) => x.name === me || x.manager === me || subHods.includes(x.manager));
  }
  if (/^SUB HOD /.test(role)) {
    return all.filter((x) => x.name === me || x.manager === me);
  }
  return all.filter((x) => x.name === me);
}

/* Is this login one of the office backend team, or a field manager who has
   been given the panel as well?

   The two are not the same thing and several screens treated them as one. A
   HOD signs in through Individual to read their team's numbers; they are not
   the person who approves an expense, clears a Biltrax draft or hands out a
   target. Those controls, and the tabs behind them, belong to Admin and
   System alone — the permission grid is for narrowing further, not for
   deciding this, because a grid that has never been filled in allows
   everything. */
export function isPanelAdmin() {
  const u = auth.user || {};
  if (u.bootstrap || u.owner) return true;
  const role = String(u.role || "").trim().toUpperCase();
  return role === "ADMIN" || role === "SYSTEM";
}

/* The names this login may see, as a lower-cased Set — for the screens that
   filter by a person's name rather than by a record's owner field. */
export function visibleNameSet(users) {
  return new Set(
    visibleUsers(users)
      .map((x) => String(x.name || "").trim().toLowerCase())
      .filter(Boolean)
  );
}

/* ---- Where a person sits: zone, state, HOD ----

   A task carries the names of the people it was given to and nothing else —
   no zone, no state, no HOD. Those belong to the people, so filtering tasks by
   any of them means looking the assignees up. A task with several people
   matches if any one of them does.

   "Under a HOD" follows the reporting line upward, so somebody who reports to
   a Sub HOD who reports to the HOD counts as that HOD's. Four levels is far
   more than the company has; it is there so a loop in the data cannot hang. */
const low = (x) => String(x || "").trim().toLowerCase();

export function userByName(users, name) {
  const n = low(name);
  if (!n) return null;
  return (users || []).find((u) => low(u.name) === n) || null;
}

export function isUnderHod(users, name, hodName) {
  const h = low(hodName);
  if (!h) return true;
  let cur = userByName(users, name);
  for (let i = 0; cur && i < 5; i++) {
    if (low(cur.name) === h) return true;
    if (low(cur.manager) === h) return true;
    cur = userByName(users, cur.manager);
  }
  return false;
}

/* the people a task was given to, as names */
export function taskPeople(t) {
  const row = t || {};
  const list = Array.isArray(row.assigneeList) && row.assigneeList.length
    ? row.assigneeList
    : String(row.assignee || row.assignedTo || "").split(",");
  return list.map((x) => String(x).trim()).filter(Boolean);
}

/* does any of this task's people match the zone / state / HOD asked for */
export function taskMatchesPlace(t, users, { zone = "", state = "", hod = "" } = {}) {
  if (!zone && !state && !hod) return true;
  const people = taskPeople(t);
  if (!people.length) return false;
  return people.some((n) => {
    const u = userByName(users, n);
    if (!u) return false;
    if (zone && low(u.zone) !== low(zone)) return false;
    if (state) {
      /* a person's own state, or any of the extra ones they cover */
      const theirs = [u.state, ...String(u.states || "").split(",")].map(low).filter(Boolean);
      if (!theirs.includes(low(state))) return false;
    }
    if (hod && !isUnderHod(users, u.name, hod)) return false;
    return true;
  });
}

/* #7 — the people ANY record is tied to (not just a task): whoever it was
   assigned to, created by, or named on as sales/spec person. Used by the
   common Zone→State→HOD→User cascade so every module filters the same way. */
export function recordPeople(r) {
  const row = r || {};
  const out = [];
  if (Array.isArray(row.assigneeList) && row.assigneeList.length) out.push(...row.assigneeList);
  else if (row.assignee) out.push(...String(row.assignee).split(","));
  if (Array.isArray(row.salesPersons) && row.salesPersons.length) out.push(...row.salesPersons);
  /* Biltrax multi-mention: a project can be worked by several people */
  if (Array.isArray(row.assignPersons) && row.assignPersons.length) out.push(...row.assignPersons);
  for (const k of ["assignedTo", "createdBy", "salesPerson", "specPerson", "passto", "assignPerson"]) {
    if (row[k]) out.push(...String(row[k]).split(",")); // split handles multi-person joined strings
  }
  return [...new Set(out.map((x) => String(x).trim()).filter(Boolean))];
}

/* does any person on this record fall inside the chosen zone / state / HOD */
export function recordMatchesPlace(r, users, { zone = "", state = "", hod = "" } = {}) {
  if (!zone && !state && !hod) return true;
  const people = recordPeople(r);
  if (!people.length) return false;
  return people.some((n) => {
    const u = userByName(users, n);
    if (!u) return false;
    if (zone && low(u.zone) !== low(zone)) return false;
    if (state) {
      const theirs = [u.state, ...String(u.states || "").split(",")].map(low).filter(Boolean);
      if (!theirs.includes(low(state))) return false;
    }
    if (hod && !isUnderHod(users, u.name, hod)) return false;
    return true;
  });
}

/* the HODs on offer in a filter — people whose role says HOD, within reach */
export function hodNamesOf(users) {
  return [...new Set((users || [])
    .filter((u) => /^hod\b/i.test(String(u.role || "").trim()))
    .map((u) => u.name)
    .filter(Boolean))].sort();
}

/* Quick check for a single person's name */
export function canSeeUser(users, name) {
  if (!name) return false;
  return visibleUsers(users).some((x) => x.name === name);
}
