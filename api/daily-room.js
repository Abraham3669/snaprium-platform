// api/daily-room.js
//
// Safe live sessions:
//  - the caller must be signed in (Firebase ID token is verified here)
//  - for circle sessions the caller must be a member of that circle and not banned
//  - the Daily room is PRIVATE, so nobody can join with just the URL; each person gets a personal token
//  - the person who OPENS the room is the host. The host's plan sets the size and length for everyone
//  - Daily itself enforces max_participants and ends the room at its expiry time
//  - Video is the expensive part, so it is metered: each paid host has a monthly video allowance and all
//    free hosts share a daily video budget. When it runs out, sessions carry on as audio-only.

import { initializeApp, getApps, cert, applicationDefault } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const DAILY = "https://api.daily.co/v1";

// Change these numbers to change the limits.
const LIMITS = {
  free: { max: 5, minutes: 40, perDay: 2 }, // perDay = sessions a person can OPEN per day
  paid: { max: 10, minutes: 120, perDay: 4 },
};

// Friend calls (direct messages). Voice is free for everyone. Video is an Orbit feature and uses the host's video allowance.
const DM_LIMITS = {
  free: { max: 2, minutes: 60, perDay: 10 }, // perDay = calls a person can START per day
  paid: { max: 2, minutes: 120, perDay: 20 },
};

// Daily bills every person in a room at the video rate (about 4x audio) once anyone shares a camera or screen.
// One unit below = one person in a room for one minute.
const VIDEO = {
  paidMonthlyMinutes: 1000, // video minutes each paid host gets per month
  paidMinToStart: 60, // a paid host needs at least this much left to open a room with video
  freeDailyMinutesAllApp: 400, // video minutes ALL free hosts share per day
};

const PAID_PLANS = ["unlimited", "premium"];
const todayKey = () => new Date().toISOString().split("T")[0];
const monthKey = () => new Date().toISOString().slice(0, 7);

function setCors(req, res) {
  const origin = req.headers.origin || "*";
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Requested-With, Accept"
  );
  res.setHeader("Vary", "Origin");
}

// Starts firebase-admin once. Reads the key the same ways most Vercel setups store it.
function getAdminApp() {
  if (getApps().length) return getApps()[0];

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (raw) {
    let json;
    try {
      json = JSON.parse(raw);
    } catch {
      json = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    }
    if (json.private_key) json.private_key = json.private_key.replace(/\\n/g, "\n");
    return initializeApp({ credential: cert(json) });
  }

  if (
    process.env.FIREBASE_PROJECT_ID &&
    process.env.FIREBASE_CLIENT_EMAIL &&
    process.env.FIREBASE_PRIVATE_KEY
  ) {
    return initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"),
      }),
    });
  }

  return initializeApp({ credential: applicationDefault() });
}

const daily = (path, options = {}) =>
  fetch(`${DAILY}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${process.env.DAILY_API_KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

// Expected problems (full, not a member, daily limit...) come back as 200 with ok:false and a code,
// so the app can show a clear message instead of a generic network error.
const refuse = (res, code, error) => res.status(200).json({ ok: false, code, error });

// ---- Video metering -------------------------------------------------------------------------
// Daily does not tell us when someone leaves, so every time anybody asks about a room we add
// (time since the last look) x (people who were in the room) to the host's tally. When a room
// ends, the next look closes it out. Tallies live in videoUsage/{id}; room state in liveRooms/{name}.
const usageRef = (db, id) => db.doc(`videoUsage/${id}`);
const hostMonthId = (uid) => `${uid}_${monthKey()}`;
const freeDayId = () => `free_${todayKey()}`;

// Video minutes still available to this host (paid: this month; free: the shared budget for today).
async function videoLeft(db, tier, hostUid) {
  try {
    const snap = await usageRef(db, tier === "paid" ? hostMonthId(hostUid) : freeDayId()).get();
    const used = snap.exists ? Number(snap.data().minutes) || 0 : 0;
    return (tier === "paid" ? VIDEO.paidMonthlyMinutes : VIDEO.freeDailyMinutesAllApp) - used;
  } catch (err) {
    console.error("[daily-room] could not read video usage", err);
    return 0;
  }
}

// count = people in the room right now (null = unknown, keep the last number).
async function meterRoom(db, name, count) {
  const ref = db.doc(`liveRooms/${name}`);
  const now = Date.now();
  try {
    return await db.runTransaction(async (t) => {
      const snap = await t.get(ref);
      if (!snap.exists) return null;
      const r = snap.data();
      const expMs = (r.exp || 0) * 1000;
      const people = r.lastCount || 0;
      const expired = now >= expMs;
      // Many people can ask at once; skip the write when nothing changed in the last 20 seconds.
      if (!expired && (count == null || count === people) && now - (r.lastTick || 0) < 20000) return r;
      const end = Math.min(now, expMs);
      const minutes = r.video && end > (r.lastTick || 0) ? ((end - r.lastTick) / 60000) * people : 0;
      if (minutes > 0) {
        t.set(
          usageRef(db, r.hostTier === "paid" ? hostMonthId(r.hostUid) : freeDayId()),
          { minutes: FieldValue.increment(minutes), updatedAt: FieldValue.serverTimestamp() },
          { merge: true }
        );
      }
      t.update(ref, { lastTick: now, lastCount: expired ? 0 : count == null ? people : count });
      return r;
    });
  } catch (err) {
    console.error("[daily-room] metering failed", err);
    return null;
  }
}

export default async function handler(req, res) {
  try {
    setCors(req, res);

    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }

    if (req.method !== "POST") {
      return res.status(200).json({
        ok: true,
        message: "daily-room API is live. Use POST to start a call.",
      });
    }

    // Push notifications share this endpoint (api/_push.js) so the project stays under Vercel's function limit.
    if (req.body && String(req.body.action || "").startsWith("push:")) {
      // Loaded only when needed, so a problem in the push file can never break video rooms.
      try {
        const { handlePush } = await import("./_push.js");
        return handlePush(req, res);
      } catch (err) {
        console.error("[push] could not load", err);
        return res.status(500).json({ ok: false, error: "Push is unavailable", detail: String(err?.message || err).slice(0, 240) });
      }
    }

    // Subscription checks share this endpoint too (api/_billing.js). Same lazy loading as push.
    if (req.body && String(req.body.action || "").startsWith("billing:")) {
      try {
        const { handleBilling } = await import("./_billing.js");
        return handleBilling(req, res);
      } catch (err) {
        console.error("[billing] could not load", err);
        return res.status(500).json({ ok: false, error: "Billing is unavailable" });
      }
    }

    // Branded emails (confirm email, reset password) share this endpoint too (api/_mail.js). Same lazy loading.
    // This sits before the sign-in check below, because "forgot password" is used by people who are not signed in.
    if (req.body && String(req.body.action || "").startsWith("mail:")) {
      try {
        const { handleMail } = await import("./_mail.js");
        return handleMail(req, res);
      } catch (err) {
        console.error("[mail] could not load", err);
        return res.status(500).json({ ok: false, error: "Email is unavailable" });
      }
    }

    const body = req.body || {};
    const roomId = body.roomId;
    const userName = String(body.userName || "Student").slice(0, 40);

    if (!roomId) {
      return res.status(400).json({ error: "Missing roomId" });
    }

    if (!process.env.DAILY_API_KEY) {
      return res.status(500).json({ error: "Missing DAILY_API_KEY on Vercel" });
    }

    // 1. Who is this? (verified by Firebase, not trusted from the browser)
    const authHeader = String(req.headers.authorization || "");
    const idToken =
      body.idToken || (authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "");
    if (!idToken) {
      return res.status(401).json({ error: "Please sign in to join a session." });
    }

    const app = getAdminApp();
    let uid;
    try {
      uid = (await getAuth(app).verifyIdToken(idToken)).uid;
    } catch {
      return res.status(401).json({ error: "Please sign in again to join a session." });
    }

    const db = getFirestore(app);

    // 2. Banned? Which plan?
    const userRef = db.doc(`users/${uid}`);
    const userSnap = await userRef.get();
    const userData = userSnap.exists ? userSnap.data() : {};
    if (userData.banned === true) {
      return refuse(res, "banned", "This account is suspended.");
    }
    const myTier = PAID_PLANS.includes(userData.plan) || userData.isUnlimited === true ? "paid" : "free";

    // 3. Circle sessions: only members of that circle may join
    const circle = /^community-([A-Za-z0-9_-]+)-session$/.exec(String(roomId));
    if (circle) {
      const cSnap = await db.doc(`communities/${circle[1]}`).get();
      if (!cSnap.exists || cSnap.data().deleted) {
        return refuse(res, "not_found", "This circle is no longer available.");
      }
      if (!(cSnap.data().members || []).includes(uid)) {
        return refuse(res, "not_member", "Join this circle to take part in its sessions.");
      }
    }

    // 3b. Friend calls: room "dm-{uidA}_{uidB}" (the two uids sorted, same as the chat). Only those two people may use it,
    //     and only while they are friends or the message request was accepted.
    const dm = /^dm-([A-Za-z0-9-]+)_([A-Za-z0-9-]+)$/.exec(String(roomId));
    if (dm) {
      const [, a, b] = dm;
      if (!(a < b) || (uid !== a && uid !== b)) {
        return refuse(res, "not_member", "This call isn't available.");
      }
      const otherUid = uid === a ? b : a;
      const [fSnap, dSnap, oSnap] = await Promise.all([
        db.doc(`friendships/${a}_${b}`).get(),
        db.doc(`dms/${a}_${b}`).get(),
        db.doc(`users/${otherUid}`).get(),
      ]);
      if (oSnap.exists && oSnap.data().banned === true) {
        return refuse(res, "not_found", "This person isn't available.");
      }
      const friends = fSnap.exists && fSnap.data().status === "accepted";
      const accepted = dSnap.exists && dSnap.data().accepted === true;
      if (!friends && !accepted) {
        return refuse(res, "not_friends", "You can call friends, or people who accepted your message request.");
      }
    }

    // Friend-call room names keep the full id so two different pairs can never share a room.
    const name = dm ? `snaprium-${roomId}` : `snaprium-${String(roomId).slice(0, 40)}`;
    const nowSec = () => Math.floor(Date.now() / 1000);

    // 4. Is there already a live room? Then we join it, and its limits stay as the host set them.
    const loadRoom = async () => {
      const r = await daily(`/rooms/${name}`);
      if (r.status === 404) return null;
      const data = await r.json();
      return data?.url ? data : null;
    };

    let room = await loadRoom();

    const isUsable = (r) => {
      const c = r?.config || {};
      return r?.privacy === "private" && !!c.max_participants && c.exp > nowSec();
    };

    // Who is in the room right now? null = Daily didn't tell us (never block anyone because of that).
    const getPresence = async () => {
      try {
        const pr = await daily(`/rooms/${name}/presence`);
        if (!pr.ok) return null;
        const p = await pr.json();
        return {
          count: p.total_count || 0,
          ids: (p.data || []).map((x) => x.userId || x.user_id).filter(Boolean),
        };
      } catch {
        return null;
      }
    };

    // Check for the "Live now" banner. It never creates a room or changes one; it only keeps the video tally up to date.
    if (body.action === "status") {
      if (!room || !isUsable(room)) {
        await meterRoom(db, name, 0);
        return res.status(200).json({ ok: true, live: false });
      }
      const presence = await getPresence();
      const live = await meterRoom(db, name, presence ? presence.count : null);
      const max = room.config.max_participants;
      const tier = max >= LIMITS.paid.max ? "paid" : "free";
      return res.status(200).json({
        ok: true,
        // for a friend call "live" means the OTHER person is in it, not you
        live: !!presence && presence.count - (dm && presence.ids.includes(uid) ? 1 : 0) > 0,
        video: !!(live && live.video),
        count: presence ? presence.count : null,
        max,
        tier,
        minutes: LIMITS[tier].minutes,
        expiresAt: room.config.exp,
      });
    }

    // Rooms made by the old version of this file were public and had no size limit. Replace them.
    if (room && !isUsable(room)) {
      await meterRoom(db, name, 0);
      await daily(`/rooms/${name}`, { method: "DELETE" }).catch(() => {});
      room = null;
    }

    // An empty leftover room keeps the old host's clock. Once it has been empty (and older than
    // 2 minutes, so a room that is just being opened is never touched) the next person starts fresh.
    let presence = null;
    if (room) {
      presence = await getPresence();
      const ageSec = room.created_at ? (Date.now() - Date.parse(room.created_at)) / 1000 : 0;
      // Friend calls: your own entry does not count (Daily is a few seconds slow to drop someone who just left),
      // and an empty call is replaced after 6 seconds, so ending a voice call and starting a video call works straight away.
      const others = presence ? presence.count - (dm && presence.ids.includes(uid) ? 1 : 0) : null;
      if (presence && others === 0 && ageSec > (dm ? 6 : 120)) {
        await meterRoom(db, name, 0);
        await daily(`/rooms/${name}`, { method: "DELETE" }).catch(() => {});
        room = null;
        presence = null;
      }
    }

    // 5. No room yet: this person becomes the host and their plan sets the limits.
    let createdNow = false;
    if (!room) {
      await meterRoom(db, name, 0); // close out any earlier room with this name
      const limit = (dm ? DM_LIMITS : LIMITS)[myTier];
      const today = todayKey();
      const countField = dm ? "dailyDmCalls" : "dailyLiveSessions";
      const dateField = dm ? "lastDmCallDate" : "lastLiveSessionDate";
      const used = userData[dateField] === today ? userData[countField] || 0 : 0;

      // Friend calls: video belongs to Orbit. This is enforced here, not only in the app.
      const wantVideo = body.video === true;
      if (dm && wantVideo && myTier !== "paid") {
        return refuse(res, "video_orbit", "Video calls are part of Orbit. Voice calls are free.");
      }

      if (limit.perDay && used >= limit.perDay) {
        return refuse(
          res,
          "daily_limit",
          dm
            ? `You can start ${limit.perDay} calls a day. You can still join calls that friends start.`
            : myTier === "paid"
            ? `You can start ${limit.perDay} sessions a day. You can still join sessions that others start.`
            : `Free accounts can start ${limit.perDay} sessions a day. You can still join sessions that others start. Orbit allows more.`
        );
      }

      // Video only if the host's allowance (paid) or today's shared budget (free) has room for it.
      // Friend calls are voice unless an Orbit host asks for video.
      const left = dm && !wantVideo ? 0 : await videoLeft(db, myTier, uid);
      const video = dm
        ? myTier === "paid" && wantVideo && left >= VIDEO.paidMinToStart
        : myTier === "paid"
        ? left >= VIDEO.paidMinToStart
        : left > 0;

      const exp = nowSec() + limit.minutes * 60;
      const createRes = await daily("/rooms", {
        method: "POST",
        body: JSON.stringify({
          name,
          privacy: "private",
          properties: {
            max_participants: limit.max,
            exp,
            eject_at_room_exp: true,
            start_video_off: true,
            start_audio_off: true,
            enable_screenshare: video,
            enable_chat: false,
          },
        }),
      });
      let data = await createRes.json();

      if (
        createRes.status === 400 &&
        String(data?.info || data?.error || "").toLowerCase().includes("already")
      ) {
        // Two people pressed Session at the same moment. The other one is the host.
        data = await loadRoom();
      } else if (data?.url) {
        createdNow = true;
        if (limit.perDay) {
          await userRef.set(
            {
              [countField]: used + 1,
              [dateField]: today,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        }
        // Remember who hosts, whether this room has video, and start the video clock.
        await db.doc(`liveRooms/${name}`).set({
          hostUid: uid,
          hostTier: myTier,
          video,
          offReason: video ? null : dm && !wantVideo ? "voice" : myTier === "paid" ? "allowance" : "budget",
          exp,
          lastTick: Date.now(),
          lastCount: 0,
          createdAt: FieldValue.serverTimestamp(),
        });
      }

      room = data?.url ? data : null;
    }

    if (!room?.url) {
      console.error("[daily-room] could not get a room");
      return res.status(500).json({ error: "Could not create study call" });
    }

    const cfg = room.config || {};
    const max = cfg.max_participants || LIMITS.free.max;
    const roomExp = cfg.exp || nowSec() + LIMITS.free.minutes * 60;

    // 6. Full? (Daily also blocks this on its side; this just gives a clear message.)
    if (presence && !presence.ids.includes(uid) && presence.count >= max) {
      return refuse(
        res,
        "full",
        `This session is full (${max} people). Try again when someone leaves.`
      );
    }

    // 7. Video or audio-only? Rooms keep the mode their host started with, and drop to audio-only
    //    for new arrivals once the host's allowance (or today's free budget) has run out.
    let people = presence ? presence.count : 0;
    if (!presence || !presence.ids.includes(uid)) people += 1;
    const meta = await meterRoom(db, name, presence || createdNow ? people : null);
    const roomTier = (meta && meta.hostTier) || (max >= LIMITS.paid.max ? "paid" : "free");
    let audioOnly = !(meta && meta.video === true);
    let audioOnlyReason = audioOnly ? (meta && meta.offReason) || "off" : null;
    if (!audioOnly && meta.hostUid && (await videoLeft(db, meta.hostTier, meta.hostUid)) <= 0) {
      audioOnly = true;
      audioOnlyReason = meta.hostTier === "paid" ? "allowance" : "budget";
    }

    // 8. A personal entry pass that stops working when the room ends
    const tokenRes = await daily("/meeting-tokens", {
      method: "POST",
      body: JSON.stringify({
        properties: {
          room_name: name,
          user_name: userName,
          user_id: uid,
          exp: roomExp,
          is_owner: false,
          // audio-only: no camera, no screen share (this is what keeps the Daily bill at the cheap rate)
          ...(audioOnly ? { enable_screenshare: false, permissions: { canSend: ["audio"] } } : {}),
        },
      }),
    });
    const tokenData = await tokenRes.json();
    if (!tokenData?.token) {
      console.error("[daily-room] token failed", tokenData);
      return res.status(500).json({ error: "Could not create study call" });
    }

    return res.status(200).json({
      ok: true,
      url: room.url,
      token: tokenData.token,
      name,
      userName,
      max,
      tier: roomTier,
      minutes: (dm ? DM_LIMITS : LIMITS)[roomTier].minutes,
      expiresAt: roomExp,
      created: createdNow, // true for the person who opened the room
      video: !audioOnly,
      audioOnlyReason, // "allowance" | "budget" | "voice" (friend call without video) | "off" | null
    });
  } catch (err) {
    console.error("[daily-room] crash", err);
    return res.status(500).json({
      error: "daily-room crashed",
      details: err.message || "Unknown error",
    });
  }
}