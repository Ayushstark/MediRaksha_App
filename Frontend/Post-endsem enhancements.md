# MediRaksha — Post End-Sem Enhancements

> This document tracks all enhancements made to the MediRaksha mobile application after the end-semester evaluation. Each entry explains what was changed, why it was changed, the technology used, and how it connects to the rest of the application.

---

## 1. Expo SDK 58 Migration

| Field | Detail |
|-------|--------|
| **Date** | 2026-11-27 |
| **Origin** | SDK 51 → SDK 58 upgrade required for latest React Native 0.88 compatibility and package alignment |
| **What changed** | Upgraded npm dependencies to Expo SDK 58; updated `app/_layout.tsx` routing (`initialRouteName` → `export const unstable_settings`); fixed `ColorValue` typing in `IconSymbol.tsx` / `IconSymbol.ios.tsx`; removed deprecated `StatusBar backgroundColor` prop from screens; removed unused `expo-av` |
| **Technology** | Expo SDK 58, React Native 0.88.1, React 19.3.0, TypeScript |
| **Connection** | Foundation change — Metro bundler, Expo Router, and TypeScript checks across `Frontend/` run on SDK 58. |

---

## 2. Backend Connectivity Fix (Axios Network Error)

| Field | Detail |
|-------|--------|
| **Date** | 2026-11-27 |
| **Origin** | `AxiosError: Network Error` on signup — `Frontend/.env` was missing so `apiClient.ts` had no live backend URL, and Render free tier takes 50+ seconds on cold starts |
| **What changed** | Created `Frontend/.env` with `EXPO_PUBLIC_BACKEND_URL=https://mediraksha-app-latest.onrender.com/api`; increased Axios request timeout in `Frontend/apiClient.ts` to 65 000 ms |
| **Technology** | Axios, Expo `EXPO_PUBLIC_*` environment variables, Render.com + Aiven PostgreSQL |
| **Connection** | `apiClient.ts` injects this base URL and JWT headers for all API services (`auth.ts`, `medirakshaApi.ts`, `hospitalService.ts`, `reportsApi.ts`). |

---

## 3. Geoapify Hospital Search Proxy Fallback

| Field | Detail |
|-------|--------|
| **Date** | 2026-11-27 |
| **Origin** | Client-side Geoapify API key was unset in `Frontend/.env`, causing console error red screens in `NearbyHospitals.tsx` |
| **What changed** | Added `searchNearbyGeoapifyHospitals()` in `Frontend/services/hospitalService.ts` calling `/api/hospital/geoapify/search` (which reads `GEOAPIFY_API_KEY` on Render); updated `NearbyHospitals.tsx` to fall back cleanly from direct Geoapify → backend proxy → OpenStreetMap/partners and downgraded log severity to `console.warn` |
| **Technology** | Geoapify Places API, Express backend proxy, Axios, OpenStreetMap Overpass/Nominatim fallback |
| **Connection** | `NearbyHospitals.tsx` → `hospitalService.ts` → Backend `/api/hospital/geoapify/search` → Geoapify API. |

---

## 4. Consistent Horizontal Tab & Filter Layout Fix

| Field | Detail |
|-------|--------|
| **Date** | 2026-11-27 |
| **Origin** | Horizontal `<ScrollView>` / `<FlatList>` tab bars expanded vertically when lists below them were empty, sliding upper tabs downward and creating large empty gaps |
| **What changed** | Added `flexGrow: 0, flexShrink: 0` to horizontal tab/filter containers across `YourReports.tsx`, `MediConnect.tsx`, `MeetingRequests.tsx`, `DoctorList.tsx`, `DiseaseEncyclopedia.tsx`, `NearbyHospitals.tsx`, `UpcomingAppointments.tsx`, `MyBedBookings.tsx`, and `SpecializationPickerModal.tsx` |
| **Technology** | React Native Flexbox (`flexGrow`, `flexShrink`) |
| **Connection** | Layout-only enhancement across patient and doctor screens so headers and tab rows stay anchored regardless of list state. |

---

## 5. Medical Records Filter Chip Sizing Fix

| Field | Detail |
|-------|--------|
| **Date** | 2026-11-29 |
| **Origin** | Category filter chips (`All Files`, `Lab Report`, `Scan (MRI, X-Ray)`, etc.) in `YourReports.tsx` appeared oversized/misaligned, pushing the records list downward |
| **What changed** | Updated `styles.filterTabs` (`flexDirection: 'row', alignItems: 'center'`), set `filterTab` height to `34` with compact `paddingHorizontal: 10` and `paddingVertical: 5`, shrank `filterCount` badge to `18×18`, and added `includeFontPadding: false` on chip text styles to prevent Android vertical clipping |
| **Technology** | React Native StyleSheet |
| **Connection** | Applies strictly to `Frontend/app/YourReports.tsx` filter bar rendering. |

---

## 6. Removal of Redundant Doctors Card on Patient Dashboard

| Field | Detail |
|-------|--------|
| **Date** | 2026-11-29 |
| **Origin** | The "Doctors" card on `PatientDashboard.tsx` duplicated the discovery/booking entry point of "Book Appointment" |
| **What changed** | Removed the `secondaryAction` ("Doctors") button and its unused styles from `Frontend/app/PatientDashboard.tsx`, making "Book Appointment" a single full-width primary action routing directly to `/BookAppointment` (while keeping "Doctors" in the slide-out drawer menu) |
| **Technology** | Expo Router, React Native Flexbox |
| **Connection** | `PatientDashboard.tsx` → `BookAppointment.tsx` (with `DoctorList.tsx` still accessible via the navigation drawer). |

---

## 7. Hybrid Patient-First Appointment Booking Flow & Edge Cases

| Field | Detail |
|-------|--------|
| **Date** | 2026-11-29 |
| **Origin** | The previous booking screen forced patients who didn't already know a doctor's name or speciality to leave booking and search elsewhere. Patients needed a hybrid, patient-first flow supporting symptom/concern discovery, hospital → speciality → doctor filtering, universal search, and booking edge-case safeguards. |
| **What changed** | Redesigned `Frontend/app/BookAppointment.tsx` into a 4-step hybrid booking flow and connected supporting screens: |

### Step 1 — Hybrid Discovery
- **Universal Search Bar**: Live matching across doctor name, speciality, hospital, and address with instant top-3 quick-jump cards to jump straight into slot selection, plus a "See all matching doctors" transition to Step 2.
- **Health Concern Grid (`constants/healthConcerns.ts`)**: 12 visual categories (Fever & General, Heart & Chest, Bone & Joint, Skin & Hair, Brain & Nerves, Child Health, Dental Care, Eye Care, Women's Health, Mental Health, ENT, Lab Tests). Clinical concerns filter Step 2 doctors by mapped specialities; Lab Tests routes to `MediConnect` on the Diagnostic Labs tab.
- **Care Type Selector (`constants/careTypes.ts`)**: Hospital (opens Step 2 pre-filtered by Hospital → Speciality → Doctor), Clinic (filters clinic doctors), Diagnostic Lab (routes to `MediConnect` labs), and Home Visit (marked with a "Soon" badge and coming-soon notice).
- **AI Symptom Match**: Natural-language symptom input classified via `classifySymptom()` (`huggingFaceService.ts`) to auto-select the best matching concern and pre-fill visit reason.

### Step 2 — Doctor & Hospital Results
- **Hospital → Speciality → Doctor Filtering**: Horizontal Hospital filter chips derived dynamically from doctor records; selecting a hospital scopes the Speciality filter chips directly underneath to the specialities available at that hospital.
- **Sorting & GPS Distance**: Sort by Nearest, Top Rated, or Available Slots. Reads granted GPS location via `expo-location` (with an "Enable GPS" pill if not yet granted) and computes client-side haversine distance fallback.
- **Empty State Recovery**: Reset-filters action and "Nearby Hospitals" shortcut when no matches exist.

### Step 3 — Schedule & Slot Selection
- **Consultation Type Toggle**: `In-Person` or `Tele-Consult`.
- **Available Date Pills & Calendar Picker**: Quick pills with live available slot counts plus native `@react-native-community/datetimepicker`.
- **Time-of-Day Slot Grouping**: Groups upcoming slots into Morning, Afternoon, and Evening sections, filtering out passed slots.
- **No Published Slots Fallback**: Displays a "Request Appointment" action (`DoctorChat` / clinic phone call / browse other doctors) when a doctor has zero published upcoming slots.

### Step 4 — Confirm & Booking Safeguards
- **Profile Completeness Gate**: Loads patient profile via `getCurrentProfile('Patient')` on focus; displays an amber warning with a "Complete" link to `/EditProfile` when incomplete and requires Name and Phone before submitting.
- **Booking For Toggle (`Myself` vs `Family Member`)**: Allows entering a family member's name and relation, appended cleanly to `reasonOfAppointment`.
- **Attachment & Confirmation Guards**: Optional medical report upload (`/user/report/upload`), passed-slot check, live slot re-validation via `getAvailableSlots()` (race-condition guard), duplicate appointment check with "View Appointments" shortcut, real server `appointmentId` rendered in the verification modal (`MED-<id>`), and local reminder scheduling via `scheduleAppointmentReminder()`.

### Supporting Appointment Management Enhancements
- **`services/medirakshaApi.ts` + `app/UpcomingAppointments.tsx`**: Added `cancelAppointment()` calling existing `DELETE /api/user/meetings/:id` so patients can **Cancel** (freeing the slot), **Reschedule** (cancelling current slot and launching `BookAppointment` pre-filled with the same doctor), or **Book Follow-up** on completed/past appointments.
- **`app/MediConnect.tsx`**: Added `initialCategory` query param support so Diagnostic Lab entries from `BookAppointment` open directly on the Labs tab.

| **Technology** | React Native, Expo Router, `expo-location`, `expo-document-picker`, `@react-native-community/datetimepicker`, `react-native-reanimated`, HuggingFace Inference API, Axios, PostgreSQL REST API |
| **Connection** | `PatientDashboard.tsx` / `UpcomingAppointments.tsx` / `DoctorDetails.tsx` / `HospitalDetails.tsx` → `BookAppointment.tsx` (uses `constants/healthConcerns.ts` & `constants/careTypes.ts`) → `medirakshaApi.ts` (`GET /user/doctor/all`, `GET /user/meetings/slot/:doctorId`, `POST /user/meetings/book`, `GET /user/meetings/all`, `DELETE /user/meetings/:id`, `GET /user/info/detail`) & `appointmentReminders.ts`. |

### Files Created / Modified in Enhancements 5–7
| File | Action | Purpose |
|------|--------|---------|
| `Frontend/constants/healthConcerns.ts` | Created | 12 health concern categories with speciality mappings |
| `Frontend/constants/careTypes.ts` | Created | Care type definitions (`Hospital`, `Clinic`, `Diagnostic Lab`, `Home Visit`) |
| `Frontend/app/BookAppointment.tsx` | Rewritten | 4-step hybrid booking flow + all edge-case guards |
| `Frontend/app/PatientDashboard.tsx` | Modified | Removed redundant Doctors card; full-width Book Appointment CTA |
| `Frontend/app/YourReports.tsx` | Modified | Compact filter chip sizing and Android text padding fix |
| `Frontend/services/medirakshaApi.ts` | Modified | Added `cancelAppointment()` (`DELETE /user/meetings/:id`) |
| `Frontend/app/UpcomingAppointments.tsx` | Modified | Added Cancel, Reschedule, and Book Follow-up actions |
| `Frontend/app/MediConnect.tsx` | Modified | Added `initialCategory` route parameter support for direct Lab navigation |
| `Frontend/Post-endsem enhancements.md` | Created/Updated | Living enhancement & architecture documentation |


---

## 8. Standing OPD Shifts, Token Queue Mode, Ward-Round Pause & Live Queue Sync

| Field | Detail |
|-------|--------|
| **Date** | 2026-11-29 |
| **Origin** | Hospital doctors follow recurring OPD shifts (Morning/Evening across clinics/hospitals) rather than manually publishing 60-minute slots every week, and real OPDs experience live events (finishing a patient → calling the next token, or stepping out for an urgent ward round). |
| **What changed** | Implemented an additive, backward-compatible backend + database + frontend architecture for standing shifts, exception-only leaves, token queues, live OPD pauses/delays, and real-time patient queue tracking. |
| **Technology** | PostgreSQL (`UNNEST` batch inserts, `FOR UPDATE` row locks, composite indexes), Express 4 SSE (`EventEmitter` `text/event-stream`), Expo Push API (`expo-notifications`), React Native smart polling |
| **Connection** | Doctor (`DoctorDashboard.tsx`, `AddAvailability.tsx`) → `medirakshaApi.ts` → Backend (`opdScheduleController.js`, `doctorSlotController.js`, `appointmentController.js`, `doctorMeetingController.js`) → Patient (`BookAppointment.tsx`, `UpcomingAppointments.tsx`). |

### A. Database Changes (For Aiven PostgreSQL Admin)
Run `Backend/src/migrations/opd_live_queue_migration.sql` (also applied idempotently on boot by `Backend/src/seed.js`):
- **Enum Extension (`appointment_status_enum`):** Added `'in_progress'` and `'on_hold'`.
- **`"Doctor"` Columns:** `"opdStatus"` (`'normal' | 'paused' | 'delayed'`), `"opdDelayMinutes"`, `"opdPausedAt"`, `"opdStatusDate"`, `"opdNote"`, `"rollingDaysAhead"` (default `14`).
- **`"User"` Column:** `"expoPushToken"` (for live turn & ward-round push alerts).
- **`"Slot"` & `"Appointment"` Columns (nullable):** `"mode"` (`'slot' | 'token'`), `"tokenNumber"`, `"sessionLabel"`, `"locationName"`.
- **New Tables:**
  - `"DoctorShift"` — stores recurring split shifts per weekday (`dayOfWeek`, `startTime`, `endTime`, `slotDurationMinutes`, `mode`, `maxTokens`, `sessionLabel`, `locationName`, `isActive`).
  - `"DoctorLeave"` — exception-only leave dates (`doctorId`, `leaveDate`, `reason`).
- **New Composite Indexes:** `idx_slot_doc_date_status`, `idx_appt_doc_date_status`, `idx_shift_doc_active`.

### B. Backend Changes (`Backend/src/`)
1. **`utils/queueEvents.js`**: In-memory `EventEmitter` (`queueEvents`) for instant SSE broadcasts + `sendExpoPushNotifications()` helper calling `https://exp.host/--/api/v2/push/send`.
2. **`controllers/opdScheduleController.js`**:
   - `ensureRollingSlotsForDoctor(doctorId)`: Lazy-materializes missing future `"Slot"` rows for the next 14 days from `"DoctorShift"` (skipping `"DoctorLeave"` dates) in a single `UNNEST` batch `INSERT`.
   - `GET /api/doctor/shifts` & `PUT /api/doctor/shifts`: Save split Morning/Evening shifts across hospitals in Slot or OPD Token mode.
   - `GET /api/doctor/leaves`, `POST /api/doctor/leaves`, `DELETE /api/doctor/leaves/:leaveDate`: Block leave dates and clear unbooked slots on those dates.
   - `PATCH /api/doctor/opd/status`: One-tap **Pause (Ward Round)**, **+Delay**, or **Resume OPD**; records pause timestamp, calculates elapsed delay on resume, emits SSE, and sends Expo Push alerts to waiting patients.
   - `POST /api/doctor/opd/next`: Transactional **"Done • Call Next"** or **"Skip"**; completes/holds current patient, promotes next patient to `in_progress`, emits SSE, and pushes *"It is your turn"* + *"2 patients ahead"* alerts.
   - `GET /api/doctor/opd/queue`: Returns today's live OPD status and ordered queue.
   - `GET /api/user/meetings/:id/live-status`: Lightweight polling endpoint returning `currentToken`, `yourToken`, `patientsAhead`, `opdStatus`, `opdDelayMinutes`, and `estimatedWaitMinutes`.
   - `GET /api/user/doctor/:doctorId/live-queue`: SSE stream (`text/event-stream`) with 25s heartbeat.
3. **`controllers/doctorSlotController.js`**: Lowered minimum slot duration from `15` to `10` minutes, replaced the N+1 `INSERT` loop in `addSlot` with a single batch `UNNEST` insert, and triggers `ensureRollingSlotsForDoctor` in `getAllSlots`.
4. **`controllers/appointmentController.js` & `doctorMeetingController.js`**:
   - Fixed the auto-`missed` update queries so waiting patients are **not** marked `'missed'` while `"Doctor"."opdStatus" = 'paused'`, and `"opdDelayMinutes"` is added to the cutoff time.
   - `getAvailableSlots` calls `ensureRollingSlotsForDoctor` and returns token/location metadata; `bookMeeting` copies `tokenNumber`, `sessionLabel`, and `locationName` onto `"Appointment"`.
5. **`controllers/userController.js` + `routes/userRoutes.js`**: Added `POST /api/user/push-token`.

### C. Frontend Changes (`Frontend/`)
- **`services/medirakshaApi.ts`**: Added shift, leave, live-queue, OPD status, call-next, and push-token API helpers; preserved token/location/OPD status fields in `normalizeSlot` & `normalizeAppointment`.
- **`app/DoctorDashboard.tsx`**: Added the **Live OPD Queue** control card (`Now Serving Token #N`, `On Schedule / Paused / Delay` badge, **Done • Call Next**, **Skip**, **Pause (Ward Round)**, **+15m Delay**, and **Resume OPD**).
- **`app/AddAvailability.tsx`**: Added `10/15/20 min` durations and a **Standing OPD** tab for configuring split Morning/Evening shifts (`Slot` vs `Token` mode, multi-hospital `locationName`) and marking leave days.
- **`app/BookAppointment.tsx`**: Step 3 displays `#Token • ~Time` badges for token-mode slots.
- **`app/UpcomingAppointments.tsx`**: Added 18-second active-app polling on appointment day showing a live queue tracker banner (`Now Serving Token #X`, `Patients Ahead`, `Est. Wait`, and Ward-Round Pause / Delay alerts) + quiet Expo push token registration.

---

## 9. Doctor Dashboard Slot & Availability Action Consolidation

| Field | Detail |
|-------|--------|
| **Date** | 2026-11-29 |
| **Origin** | `DoctorDashboard.tsx` contained redundant entry points ("Weekly Slots" and "Manage Slots" tiles, plus "Publish New Slots" in the empty state), which all pointed to the same underlying scheduling screen (`/AddAvailability`). Additionally, the bottom navigation bar (`Home`, `Patients`, `Visits`, `Slots`) completely duplicated actions already accessible via Quick Action tiles and the slide-out navigation drawer. |
| **What changed** | 1. Consolidated the redundant tiles into a single **"Schedule & Slots"** tile (`title: "Schedule & Slots"`, `subtitle: "Shifts, tokens & timings"`) and paired it with **"Requests"** (`/MeetingRequests`) to give the doctor quick access to appointment approvals.<br>2. Updated the empty state button to **"Set Schedule / Slots"**.<br>3. Renamed the header in `AddAvailability.tsx` from *"Publish Slots"* to **"Schedule & Slots"** (`"Standing shifts, token capacity & slot controls"`).<br>4. Removed the bottom footer tab bar (`featureBar` with `FooterTab` components: Home, Patients, Visits, Slots) and reclaimed bottom padding on the main scroll view, giving the screen a cleaner, un-cluttered native dashboard layout. |
| **Technology** | React Native, Expo Router, React Native StyleSheet |
| **Connection** | `Frontend/app/DoctorDashboard.tsx` → `Frontend/app/AddAvailability.tsx` & `Frontend/app/MeetingRequests.tsx`. |



## 10. Doctor Visibility Fix — Honorific-Aware Search & Cold-Start Retry

| Field | Detail |
|-------|--------|
| **Date** | 2026-11-30 |
| **Origin** | Patients searching "Dr. Kanhaiya Lal" in the Book Appointment screen (Step 2) saw "0 doctors found" even though the doctor profile existed in the database and had published slots. The root cause was twofold: (1) the frontend search tokenized the query by whitespace and required **every** token to match — the token `"dr."` failed against a DB-stored name `"Kanhaiya Lal"` (without prefix), and (2) the primary `/user/doctor/all` API call had no retry, so Render.com cold-start timeouts silently fell through to a less reliable fallback that could also miss doctors. |
| **What changed** | **Frontend — `BookAppointment.tsx`:**<br>1. `filteredDoctorList` search now strips common honorific tokens (`Dr.`, `Mr.`, `Ms.`, `Mrs.`, `Prof.`) before matching, and augments the haystack with `"dr. <name>"` so queries work regardless of whether the prefix is stored.<br>2. `quickSearchMatches` (Step 1 preview) uses the same honorific-aware logic.<br>3. Direct-doctor `useEffect` match (for navigation from DoctorDetails) now strips honorifics from both the passed name and the stored name before comparing.<br><br>**Frontend — `services/medirakshaApi.ts` (`getDoctors`):**<br>4. The primary `/user/doctor/all` call now retries once (with a 2-second delay) before falling through to the search-term fallback, handling Render.com cold starts gracefully.<br><br>**Backend — `controllers/userDoctorController.js`:**<br>5. `getAllDoctors` strips `Dr./Mr./Ms./Mrs./Prof.` prefix from the `q` search parameter before building the SQL `ILIKE` clause.<br>6. `getDoctorByName` strips the same honorific prefix from the `:name` route parameter. |
| **Technology** | TypeScript, React Native `useMemo`, PostgreSQL `ILIKE`, Axios retry pattern |
| **Connection** | `Frontend/app/BookAppointment.tsx` → `Frontend/services/medirakshaApi.ts` (`getDoctors`) → `Backend/src/controllers/userDoctorController.js` (`getAllDoctors`, `getDoctorByName`). Generic fix — applies to **all** doctors and patients, no hardcoding. |


## 11. Doctor Fetch 500 Fix & Live Emergency SOS Backend

| Field | Detail |
|-------|--------|
| **Date** | 2026-11-30 |
| **Origin** | 1. `GET /api/user/doctor/all` returned HTTP 500 on both attempts, forcing `getDoctors()` into a search fallback whose 1-character queries (`'a'`, `'e'`, etc.) were rejected with HTTP 400 (`Name must be at least 2 characters`), leaving only `'dr'` results and missing doctors stored without `'Dr.'`.<br>2. Pressing *"Send SOS with my location"* in `SOS.tsx` returned 404 (*"The emergency service is not live on the configured backend"*) because `/api/emergency/create` was not implemented on the backend. |
| **What changed** | **Backend — `controllers/userDoctorController.js`:**<br>1. Decoupled `getAllDoctors` into a safe `"Doctor"` query plus a `try/catch`-guarded `"Slot"` query using safe `::date` / `LEFT(::text, 5)` casts so legacy slot rows never cause a 500.<br>2. Lowered `getDoctorByName` minimum query length to 1 character.<br><br>**Frontend — `app/BookAppointment.tsx` & `services/medirakshaApi.ts`:**<br>3. Normalized dots before tokenizing search queries so `"Dr.Kanhaiya"` (no space) also matches `"Kanhaiya Lal"`.<br>4. Updated `getDoctors()` fallback `searchTerms` to 2-character substrings (`'dr'`, `'ka'`, `'ra'`, etc.) so fallback works against both old and new backends.<br><br>**Backend — Emergency SOS (`emergencyController.js`, `emergencyRoutes.js`, `server.js`, `seed.js`):**<br>5. Added `"Emergency"` table to `seed.js` (plus lazy `ensureEmergencyTable()`).<br>6. Implemented `POST /api/emergency/create`, `GET /api/emergency/my`, `GET /api/emergency/verify/:token`, and `PATCH /api/emergency/:emergencyId/resolve` returning `emergency_id`, `emergency_token`, `token_expires_at`, `qr_payload` (with GPS, Maps URL, blood group, allergies, and emergency contact), and `family_notifications_queued`. |
| **Technology** | Node.js, Express, PostgreSQL, Crypto, TypeScript |
| **Connection** | `Frontend/app/SOS.tsx` → `Frontend/services/emergencyApi.ts` → `Backend/src/routes/emergencyRoutes.js` → `Backend/src/controllers/emergencyController.js`; `Frontend/app/BookAppointment.tsx` → `Frontend/services/medirakshaApi.ts` → `Backend/src/controllers/userDoctorController.js`. |
