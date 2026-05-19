import { FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";

// ── Quiz data ──────────────────────────────────────────────────────────────
const quizQuestions = [
  {
    question: "أين تقع كلية علوم الحاسب والمعلومات (CCIS) للطلاب؟",
    optionA: "مبنى 31",
    optionB: "مبنى 21",
    correct: "left",
  },
  {
    question: "ما هو اللون الشهير لحافلات جامعة الملك سعود؟",
    optionA: "أزرق",
    optionB: "أخضر",
    correct: "left",
  },
  {
    question: "متى تم انشاء قسم هندسة البرمجيات في جامعة سعود؟",
    optionA: "2004",
    optionB: "2006",
    correct: "right",
  },
];

// ── DOM refs ───────────────────────────────────────────────────────────────
const video       = document.getElementById("webcam");
const canvas      = document.getElementById("overlay");
const ctx         = canvas.getContext("2d");
const statusEl    = document.getElementById("status");
const questionEl  = document.getElementById("question-text");
const optionAEl   = document.getElementById("option-a-text");
const optionBEl   = document.getElementById("option-b-text");
const scoreEl     = document.getElementById("score-value");
const feedbackEl  = document.getElementById("feedback");
const zoneLeftEl  = document.getElementById("zone-left");
const zoneRightEl = document.getElementById("zone-right");
const barLeft     = document.getElementById("timer-bar-left");
const barRight    = document.getElementById("timer-bar-right");

// ── Game state ─────────────────────────────────────────────────────────────
let score           = 0;
let currentQuestion = null;
let dwellZone       = null;
let dwellStart      = null;
let locked          = false;
const DWELL_MS      = 1500;

// ── Quiz helpers ───────────────────────────────────────────────────────────
function loadQuestion() {
  const q = quizQuestions[Math.floor(Math.random() * quizQuestions.length)];
  currentQuestion = q;
  questionEl.innerHTML = q.question;
  optionAEl.innerHTML  = q.optionA;
  optionBEl.innerHTML  = q.optionB;

  locked     = false;
  dwellZone  = null;
  dwellStart = null;
  barLeft.style.width  = "0%";
  barRight.style.width = "0%";
  zoneLeftEl.className  = "zone";
  zoneRightEl.className = "zone";
  feedbackEl.className  = "";
  feedbackEl.textContent = "";
}

// BUG FIX: guard against null currentQuestion so handleAnswer
// never throws and never kills the animation loop.
function handleAnswer(zone) {
  if (!currentQuestion || locked) return;
  locked = true;

  const correct = zone === currentQuestion.correct;

  if (correct) {
    score++;
    scoreEl.textContent = score;
    feedbackEl.textContent = "Correct!";
    feedbackEl.className = "show-correct";
    (zone === "left" ? zoneLeftEl : zoneRightEl).classList.add("zone-correct");
  } else {
    feedbackEl.textContent = "Wrong!";
    feedbackEl.className = "show-wrong";
    (zone === "left" ? zoneLeftEl : zoneRightEl).classList.add("zone-wrong");
  }

  setTimeout(loadQuestion, 1500);
}

// ── Head-yaw zone detection ────────────────────────────────────────────────
//
// MediaPipe landmarks are in raw camera space: x=0 is camera-left,
// x=1 is camera-right.  Because the camera faces the user:
//   camera-left  = user's RIGHT side
//   camera-right = user's LEFT side
//
// We measure yaw by comparing the nose tip (landmark 1) to the midpoint
// between the outer eye corners (33 = face's anatomical left eye outer
// corner; 263 = face's anatomical right eye outer corner).
//
// When the user turns their head to THEIR LEFT:
//   nose swings to camera-right → nose.x rises → yaw > 0 → "left" zone
//   (with CSS scaleX(-1) on the canvas, high x also appears on visual LEFT)
//
// When the user turns their head to THEIR RIGHT:
//   nose swings to camera-left → nose.x falls → yaw < 0 → "right" zone
//
const IDX_NOSE  = 1;
const IDX_EYE_L = 33;   // face's left eye outer corner → camera-right, high x
const IDX_EYE_R = 263;  // face's right eye outer corner → camera-left, low x

// Lowered from 0.25 → 0.15 so a gentle tilt is enough to register.
const YAW_THRESHOLD = 0.15;

function getZone(face) {
  const nose = face[IDX_NOSE];
  const eyeL = face[IDX_EYE_L];
  const eyeR = face[IDX_EYE_R];

  const eyeMidX   = (eyeL.x + eyeR.x) / 2;
  const halfWidth = Math.abs(eyeL.x - eyeR.x) / 2;
  if (halfWidth < 0.01) return null;   // face too small or sideways

  const yaw = (nose.x - eyeMidX) / halfWidth;

  if (yaw >  YAW_THRESHOLD) return "left";
  if (yaw < -YAW_THRESHOLD) return "right";
  return null;
}

// ── Dwell-timer logic ──────────────────────────────────────────────────────
function updateDwell(zone, now) {
  if (zone !== dwellZone) {
    dwellZone  = zone;
    dwellStart = zone ? now : null;
    barLeft.style.width  = "0%";
    barRight.style.width = "0%";
    zoneLeftEl.classList.remove("zone-active");
    zoneRightEl.classList.remove("zone-active");
  }

  if (zone === null) return;

  const progress = Math.min((now - dwellStart) / DWELL_MS, 1);

  if (zone === "left") {
    zoneLeftEl.classList.add("zone-active");
    barLeft.style.width = `${progress * 100}%`;
  } else {
    zoneRightEl.classList.add("zone-active");
    barRight.style.width = `${progress * 100}%`;
  }

  if (progress >= 1) handleAnswer(zone);
}

// ── Face drawing ───────────────────────────────────────────────────────────
function drawFace(face, zone) {
  const W = canvas.width;
  const H = canvas.height;

  const eyeL = face[IDX_EYE_L];
  const eyeR = face[IDX_EYE_R];

  // Eye-to-eye reference line
  ctx.beginPath();
  ctx.moveTo(eyeL.x * W, eyeL.y * H);
  ctx.lineTo(eyeR.x * W, eyeR.y * H);
  ctx.strokeStyle = "rgba(255,255,255,0.45)";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Eye dots
  for (const lm of [eyeL, eyeR]) {
    ctx.beginPath();
    ctx.arc(lm.x * W, lm.y * H, 7, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.fill();
  }

  // Nose-tip dot — indigo in a zone, red when neutral
  const nose = face[IDX_NOSE];
  ctx.beginPath();
  ctx.arc(nose.x * W, nose.y * H, 14, 0, Math.PI * 2);
  ctx.fillStyle = zone ? "#6366f1" : "#ff3b30";
  ctx.fill();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 3;
  ctx.stroke();
}

// ── MediaPipe setup ────────────────────────────────────────────────────────
const vision = await FilesetResolver.forVisionTasks(
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm"
);

const faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
  baseOptions: {
    modelAssetPath:
      "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    delegate: "GPU",
  },
  runningMode: "VIDEO",
  numFaces: 1,
  outputFaceBlendshapes: false,
  outputFacialTransformationMatrixes: false,
});

// BUG FIX: call loadQuestion() HERE, right after the model loads,
// not inside the loadeddata handler.  This guarantees currentQuestion
// is never null when handleAnswer runs, even if the video event is slow.
loadQuestion();
statusEl.textContent = "Model ready — allow camera access";

// ── Webcam ─────────────────────────────────────────────────────────────────
const stream = await navigator.mediaDevices.getUserMedia({ video: true });
video.srcObject = stream;
await video.play();

// Start the loop immediately after play() — no events needed.
// Canvas dimensions are set inside detectLoop() the first frame that
// video.videoWidth becomes non-zero. This eliminates the race condition
// where loadedmetadata fires before our listener is registered.
detectLoop();

// ── Detection loop ─────────────────────────────────────────────────────────
let lastTimestamp = -1;

// BUG FIX: grace period — only reset the dwell zone after the face has
// been absent (or outside all zones) for GRACE_FRAMES consecutive frames.
// This prevents brief detection blips from resetting a nearly-full timer.
let noZoneFrames    = 0;
let stableZone      = null; // the zone fed into updateDwell
const GRACE_FRAMES  = 8;    // ~130 ms at 60 fps

function detectLoop() {
  // BUG FIX: wrap the entire body in try/catch so a single bad frame
  // can never kill the loop.  requestAnimationFrame is ALWAYS called.
  try {
    // Size the canvas the first frame that video dimensions are available.
    // Done here instead of on a video event to avoid the loadedmetadata
    // race condition (it fires before our listener is added for live streams).
    if (video.videoWidth > 0 && canvas.width === 0) {
      canvas.width  = video.videoWidth;
      canvas.height = video.videoHeight;
      statusEl.style.display = "none";
    }

    const now = performance.now();

    if (now !== lastTimestamp) {
      const result = faceLandmarker.detectForVideo(video, now);
      lastTimestamp = now;

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      let rawZone = null;

      for (const face of result.faceLandmarks) {
        rawZone = getZone(face);
        drawFace(face, rawZone);
      }

      // Apply grace period: accumulate null frames before committing to null
      if (rawZone !== null) {
        noZoneFrames = 0;
        stableZone   = rawZone;
      } else {
        noZoneFrames++;
        if (noZoneFrames >= GRACE_FRAMES) {
          stableZone = null;
        }
        // else: keep the last known zone for a few more frames
      }

      if (!locked) {
        updateDwell(stableZone, now);
      }
    }
  } catch (err) {
    console.error("detectLoop error:", err);
  }

  requestAnimationFrame(detectLoop); // always reschedule, even after errors
}
