import { createContext, useContext, useEffect, useRef, useState } from "react"
import { api, type ApiNotification, type ApiReport, type ApiResident, type ResidentProfileInput, type User } from "./api"
import { classifyReportPhoto, type ImageModelResult } from "./imageModel"

// ─── Types ────────────────────────────────────────────────────────────────────

type Status = "Submitted" | "In Review" | "In Progress" | "Resolved" | "Rejected"
const CATEGORIES = [
  "Infrastructure",
  "Public Safety",
  "Sanitation",
  "Environment",
  "Public Spaces",
  "Other",
] as const
type Category = typeof CATEGORIES[number]
type Priority = "Low" | "Medium" | "High" | "Urgent"

interface Report {
  id: string

  reportId: number

  description: string
  location: string
  category: Category
  priority: Priority
  status: Status
  submittedAt: string
  updatedAt: string
  photo?: string
  photoHint?: string | null
  aiSummary: string
  aiConfirmed: boolean

  reviewed?: boolean
  resident: string
  satisfactionRating?: number
  adminComments?: AdminComment[]

  aiStatus?: string

  aiConsistency?: string | null

  aiConfidence?: number | null

  aiReason?: string | null

  aiCategory?: string | null

  aiPriority?: string | null

  aiVisibleIssue?: string | null

  needsVerification?: boolean
  isSynthetic?: boolean

  history?: {
    from_status: string | null
    to_status: string
    created_at: string
    actor: string
  }[]
}

interface AdminComment {
  id: string
  author: string
  text: string
  createdAt: string
}

const CivicContext = createContext<{
  user: User | null
  reports: Report[]
  addressOptions: string[]
  addressOptionsReady: boolean
  addressOptionsError: string
  notificationCount: number
  syncNotificationCount: (count: number) => void
  openResidentReport: (id: number) => void
}>({
  user: null,
  reports: [],
  addressOptions: [],
  addressOptionsReady: false,
  addressOptionsError: "",
  notificationCount: 0,
  syncNotificationCount: () => {},
  openResidentReport: () => {},
})
const isOpenStatus = (status: Status) =>
  status !== "Resolved" && status !== "Rejected"
const MAX_REPORT_PHOTO_BYTES = 5 * 1024 * 1024
const MAX_REPORT_PHOTO_PIXELS = 12_000_000
const effectiveCategory = (report: Report): Category | null =>
  report.reviewed
    ? report.category
    : (report.aiCategory as Category | null ?? null)
const effectivePriority = (report: Report): Priority | null =>
  report.reviewed
    ? report.priority
    : (report.aiPriority as Priority | null ?? null)

function initials(name = "") {
  return (
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join("") || "U"
  )
}

function passwordRuleChecks(value: string) {
  return [
    value.length >= 10,
    /[a-z]/.test(value),
    /[A-Z]/.test(value),
    /[0-9]/.test(value),
    /[^A-Za-z0-9]/.test(value),
  ]
}

type Screen = "onboarding" | "password-change" | "resident-home" | "resident-new" | "resident-ai" | "resident-detail" | "resident-profile" | "resident-notifications" | "admin-dashboard" | "admin-statistics" | "admin-residents" | "admin-review"

const routeScreens: Screen[] = [
  "resident-home",
  "resident-new",
  "resident-ai",
  "resident-detail",
  "resident-profile",
  "resident-notifications",
  "admin-dashboard",
  "admin-statistics",
  "admin-residents",
  "admin-review",
]
function readRoute(): { screen: Screen | null; reportId: number | null } {
  const params = new URLSearchParams(window.location.search)
  const candidate = params.get("screen") as Screen | null
  const id = Number(params.get("report"))
  return {
    screen: candidate && routeScreens.includes(candidate) ? candidate : null,
    reportId: Number.isSafeInteger(id) && id > 0 ? id : null,
  }
}

function formatManilaDate(value: string, dateOnly = false): string {
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)
    ? value
    : `${value.replace(" ", "T")}+08:00`
  const date = new Date(normalized)
  if (Number.isNaN(date.getTime())) return value
  const options: Intl.DateTimeFormatOptions = dateOnly
    ? { dateStyle: "medium", timeZone: "Asia/Manila" }
    : { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" }
  return new Intl.DateTimeFormat("en-PH", options).format(date)
}

// ─── Mock Data ────────────────────────────────────────────────────────────────

const STATUS_STYLES: Record<Status, string> = {
  Submitted: "bg-slate-100 text-slate-600",
  "In Review": "bg-amber-50 text-amber-700",
  "In Progress": "bg-blue-50 text-blue-700",
  Resolved: "bg-emerald-50 text-emerald-700",
  Rejected: "bg-red-50 text-red-600",
}

const STATUS_ACCENT: Record<Status, string> = {
  Submitted: "#94A3B8",
  "In Review": "#D97706",
  "In Progress": "#2357C3",
  Resolved: "#059669",
  Rejected: "#DC2626",
}

const PRIORITY_ACCENT: Record<Priority, string> = {
  Low: "#94A3B8",
  Medium: "#D97706",
  High: "#EA580C",
  Urgent: "#DC2626",
}

const PRIORITY_STYLES: Record<Priority, string> = {
  Low: "bg-slate-100 text-slate-600",
  Medium: "bg-amber-50 text-amber-700",
  High: "bg-orange-50 text-orange-700",
  Urgent: "bg-red-50 text-red-600",
}

// ─── Shared UI ────────────────────────────────────────────────────────────────

function StatusPill({ status }: { status: Status }) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${STATUS_STYLES[status]}`}
    >
      {status}
    </span>
  )
}

function PriorityPill({ priority }: { priority: Priority }) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${PRIORITY_STYLES[priority]}`}
    >
      {priority}
    </span>
  )
}

function AIBadge() {
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-indigo-50 text-indigo-600 border border-indigo-200 whitespace-nowrap">
      ✦ AI Suggested
    </span>
  )
}

function CategoryIcon({
  category,
  size = 14,
}: {
  category: Category
  size?: number
}) {
  const s = size
  const icons: Record<Category, React.ReactNode> = {
    Infrastructure: (
      <svg width={s} height={s} viewBox="0 0 14 14" fill="none">
        <path
          d="M2 12V6l5-4 5 4v6M5 12V8h4v4"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
    "Public Safety": (
      <svg width={s} height={s} viewBox="0 0 14 14" fill="none">
        <path
          d="M7 1.5 11.5 3v3.5c0 2.8-1.8 4.7-4.5 6-2.7-1.3-4.5-3.2-4.5-6V3L7 1.5Z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="m5 7 1.3 1.3L9.5 5"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
    Sanitation: (
      <svg width={s} height={s} viewBox="0 0 14 14" fill="none">
        <path
          d="M3 4h8l-.8 7H3.8L3 4Z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="M1.5 4h11M5 4V2.5h4V4"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    ),
    Environment: (
      <svg width={s} height={s} viewBox="0 0 14 14" fill="none">
        <path
          d="M11.5 2.5C6 2.7 3 5.2 3 8.5c0 1.7 1.2 3 3 3 3.4 0 5.3-3.6 5.5-9Z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="M2 12c1.5-2.6 3.8-4.7 7-6.2"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    ),
    "Public Spaces": (
      <svg width={s} height={s} viewBox="0 0 14 14" fill="none">
        <path
          d="M2 12h10M3.5 12V7h7v5M2.5 7 7 3l4.5 4M5.5 7v5M8.5 7v5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
    Other: (
      <svg width={s} height={s} viewBox="0 0 14 14" fill="none">
        <circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M7 4v3.5L9 9"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  }
  return <span className="text-slate-500">{icons[category]}</span>
}

function PinIcon() {
  return (
    <svg
      width="10"
      height="12"
      viewBox="0 0 10 12"
      fill="none"
      className="shrink-0"
    >
      <path
        d="M5 0C2.79 0 1 1.79 1 4c0 2.79 4 8 4 8s4-5.21 4-8c0-2.21-1.79-4-4-4Zm0 5.5A1.5 1.5 0 1 1 5 2.5a1.5 1.5 0 0 1 0 3Z"
        fill="#94A3B8"
      />
    </svg>
  )
}

function ReportPhoto({
  src,
  alt,
  buttonClassName = "group block w-full cursor-zoom-in rounded-2xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/40",
  imageClassName = "h-52 w-full rounded-2xl object-cover transition-opacity group-hover:opacity-90",
}: {
  src: string
  alt: string
  buttonClassName?: string
  imageClassName?: string
}) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false)
    }
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    window.addEventListener("keydown", onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`View full size: ${alt}`}
        className={buttonClassName}
      >
        <img
          src={src}
          alt={alt}
          className={imageClassName}
        />
        <span className="sr-only">Open full-size photo</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={alt}
          onClick={(event) => {
            if (event.target === event.currentTarget) setOpen(false)
          }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4 md:p-10"
        >
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close full-size photo"
            className="absolute right-4 top-4 flex min-h-11 min-w-11 items-center justify-center rounded-full bg-white text-2xl text-slate-900 shadow-lg focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-400"
          >
            ×
          </button>
          <img
            src={src}
            alt={alt}
            className="max-h-[calc(100vh-5rem)] max-w-full object-contain"
          />
        </div>
      )}
    </>
  )
}

function LogoutIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path
        d="M6 2H3a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M10 11l3-3-3-3M13 8H6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function CivicLogo({ size = 32 }: { size?: number }) {
  return (
    <div
      className="rounded-xl flex items-center justify-center shrink-0"
      style={{ width: size, height: size, background: "#2357C3" }}
    >
      <svg
        width={size * 0.55}
        height={size * 0.55}
        viewBox="0 0 18 18"
        fill="none"
      >
        <path
          d="M9 2L11.2 7H16L12.3 10.1L13.9 15L9 12L4.1 15L5.7 10.1L2 7H6.8L9 2Z"
          fill="white"
        />
      </svg>
    </div>
  )
}

// ─── Sidebars ─────────────────────────────────────────────────────────────────

function ResidentSidebar({
  screen,
  onNav,
  navigationLocked = false,
}: {
  screen: Screen
  onNav: (s: Screen) => void
  navigationLocked?: boolean
}) {
  const reportsActive = ["resident-home", "resident-detail", "resident-ai"].includes(screen)
  const navItems = [
    {
      id: "resident-home" as Screen,
      label: "My Reports",
      icon: (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path
            d="M2 4h12M2 8h12M2 12h8"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      ),
    },
    {
      id: "resident-new" as Screen,
      label: "New Report",
      icon: (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path
            d="M8 3v10M3 8h10"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      ),
    },
    {
      id: "resident-profile" as Screen,
      label: "My Profile",
      icon: (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <circle
            cx="8"
            cy="5.5"
            r="2.5"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M2.5 13c0-2.485 2.462-4.5 5.5-4.5s5.5 2.015 5.5 4.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      ),
    },
  ]
  return (
    <aside className="hidden md:flex w-64 shrink-0 flex-col bg-navy text-white">
      <div className="flex items-center gap-3 px-5 py-6">
        <div className="flex items-center gap-2.5">
          <CivicLogo size={40} />
          <div>
            <p className="text-lg font-extrabold tracking-tight text-white">CivicAI</p>
            <p className="text-xs text-white/60">Community reporting</p>
          </div>
        </div>
      </div>
      <nav className="flex-1 space-y-1.5 px-3 py-2" aria-label="Resident navigation">
        {navItems.map((item) => {
          const active = item.id === "resident-home" ? reportsActive : screen === item.id
          return (
          <button
            key={item.id}
            onClick={() => onNav(item.id)}
            disabled={navigationLocked}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-12 w-full items-center gap-3.5 rounded-xl px-4 text-left text-[15px] font-semibold transition-colors ${active ? "bg-brand text-white shadow-lg shadow-black/20" : "text-white/70 hover:bg-white/10 hover:text-white"} ${navigationLocked ? "cursor-not-allowed opacity-50" : ""}`}
          >
            {item.icon}
            <span className="flex-1">{item.label}</span>
          </button>
          )
        })}
      </nav>
    </aside>
  )
}

function AdminSidebar({
  screen,
  onNav,
  navigationLocked = false,
}: {
  screen: Screen
  onNav: (s: Screen) => void
  navigationLocked?: boolean
}) {
  const { user } = useContext(CivicContext)
  const [showProfile, setShowProfile] = useState(false)
  const reportsActive =
    screen === "admin-dashboard" || screen === "admin-review"
  return (
    <>
    <aside className="hidden md:flex w-64 shrink-0 flex-col bg-navy text-white">
      <div className="flex items-center gap-3 px-5 py-6">
        <div className="flex items-center gap-2.5">
          <CivicLogo size={40} />
          <div>
            <p className="text-lg font-extrabold tracking-tight text-white">CivicAI</p>
            <p className="text-xs text-white/60">Community reporting</p>
          </div>
        </div>
      </div>
      <nav className="flex-1 space-y-1.5 px-3 py-2" aria-label="Admin navigation">
        <button disabled={navigationLocked} onClick={() => onNav("admin-dashboard")} aria-current={reportsActive ? "page" : undefined} className={`flex min-h-12 w-full items-center gap-3.5 rounded-xl px-4 text-left text-[15px] font-semibold transition-colors ${reportsActive ? "bg-brand text-white shadow-lg shadow-black/20" : "text-white/70 hover:bg-white/10 hover:text-white"} ${navigationLocked ? "cursor-not-allowed opacity-50" : ""}`}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path
              d="M2 4h12M2 8h12M2 12h8"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
          Reports
        </button>
        <button disabled={navigationLocked} onClick={() => onNav("admin-statistics")} aria-current={screen === "admin-statistics" ? "page" : undefined} className={`flex min-h-12 w-full items-center gap-3.5 rounded-xl px-4 text-left text-[15px] font-semibold transition-colors ${screen === "admin-statistics" ? "bg-brand text-white shadow-lg shadow-black/20" : "text-white/70 hover:bg-white/10 hover:text-white"} ${navigationLocked ? "cursor-not-allowed opacity-50" : ""}`}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path
              d="M3 13V8M8 13V3M13 13V6"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            />
          </svg>
          Statistics
        </button>
        <button disabled={navigationLocked} onClick={() => onNav("admin-residents")} aria-current={screen === "admin-residents" ? "page" : undefined} className={`flex min-h-12 w-full items-center gap-3.5 rounded-xl px-4 text-left text-[15px] font-semibold transition-colors ${screen === "admin-residents" ? "bg-brand text-white shadow-lg shadow-black/20" : "text-white/70 hover:bg-white/10 hover:text-white"} ${navigationLocked ? "cursor-not-allowed opacity-50" : ""}`}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.1 2.9-5.5 6.5-5.5s6.5 2.4 6.5 5.5M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5c2 .7 3.5 2.5 3.5 5.5" />
          </svg>
          Residents
        </button>
      </nav>
      <div className="border-t border-white/10 p-3">
        <div className="flex min-h-12 items-center gap-2 rounded-xl px-2">
          <button type="button" onClick={() => setShowProfile(true)} aria-label="Open admin profile and password settings" className="flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50">
            <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10 text-xs font-bold text-white">{initials(user?.name)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-white">{user?.name ?? "Admin"}</span>
              <span className="block text-xs capitalize text-white/60">{user?.role ?? "admin"} · Profile</span>
            </span>
          </button>
          <button onClick={() => onNav("onboarding")} aria-label="Sign out" title="Sign out" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-red-300 transition-colors hover:bg-red-500/15 hover:text-red-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300">
            <LogoutIcon />
          </button>
        </div>
      </div>
    </aside>
    {showProfile && <AdminProfilePopup user={user} onClose={() => setShowProfile(false)} />}
    </>
  )
}

function AdminProfilePopup({ user, onClose }: { user: User | null; onClose: () => void }) {
  const [passwordDirty, setPasswordDirty] = useState(false)
  const closeSafely = () => {
    if (passwordDirty && !window.confirm("Discard the unsaved password change?")) return
    onClose()
  }
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") closeSafely() }
    window.addEventListener("keydown", closeOnEscape)
    return () => window.removeEventListener("keydown", closeOnEscape)
  }, [passwordDirty, onClose])
  return <div className="fixed inset-0 z-[60] grid place-items-center overflow-y-auto bg-slate-950/55 p-4" onMouseDown={event => event.target === event.currentTarget && closeSafely()}>
    <section role="dialog" aria-modal="true" aria-labelledby="admin-profile-title" className="my-auto max-h-[94vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-300 bg-white p-5 shadow-xl sm:p-7">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-indigo-100 font-bold text-indigo-700">{initials(user?.name)}</span>
          <div className="min-w-0"><h2 id="admin-profile-title" className="truncate text-xl font-bold text-ink">{user?.name ?? "Admin profile"}</h2><p className="truncate text-sm text-muted">{user?.email ?? "Administrator"}</p></div>
        </div>
        <button type="button" onClick={closeSafely} aria-label="Close admin profile" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-xl text-muted hover:bg-paper">×</button>
      </div>
      <PasswordChangeForm compact onDirtyChange={setPasswordDirty} />
    </section>
  </div>
}

function WorkspaceHeader({ role, onNav }: { role: "resident" | "admin"; onNav: (s: Screen) => void }) {
  const { user } = useContext(CivicContext)
  const name = user?.name ?? "Account"
  const [showAdminProfile, setShowAdminProfile] = useState(false)
  return (
    <>
      {role === "resident" && <header className="hidden h-[68px] shrink-0 items-center justify-end border-b border-line bg-white px-6 md:flex lg:px-8">
        <div className="flex items-center gap-3">
          <ResidentNotificationBell />
          <div className="text-right leading-tight">
            <p className="text-sm font-bold text-ink">{name}</p>
            <p className="text-xs capitalize text-muted">{role}</p>
          </div>
          <div aria-hidden="true" className="grid h-10 w-10 place-items-center rounded-full bg-brand-soft text-xs font-bold text-brand">{initials(name)}</div>
        </div>
      </header>}
      <header className="flex h-14 shrink-0 items-center justify-between bg-navy px-4 text-white md:hidden">
        <div className="flex items-center gap-2.5"><CivicLogo size={30} /><span className="font-extrabold">CivicAI</span></div>
        <div className="flex items-center gap-2">{role === "resident" && <ResidentNotificationBell compact />}{role === "admin" && <><button type="button" onClick={() => setShowAdminProfile(true)} aria-label="Open admin profile and password settings" className="grid h-10 w-10 place-items-center rounded-full bg-white/10 text-xs font-bold text-white hover:bg-white/20">{initials(name)}</button><button onClick={() => onNav("onboarding")} aria-label="Sign out" title="Sign out" className="grid h-10 w-10 place-items-center rounded-lg text-red-300 hover:bg-red-500/15 hover:text-red-200"><LogoutIcon /></button></>}</div>
      </header>
      {role === "admin" && showAdminProfile && <AdminProfilePopup user={user} onClose={() => setShowAdminProfile(false)} />}
    </>
  )
}

function ResidentNotificationBell({ compact = false }: { compact?: boolean }) {
  const { notificationCount, syncNotificationCount, openResidentReport } = useContext(CivicContext)
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<ApiNotification[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [busyId, setBusyId] = useState<number | null>(null)
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    setError("")
    api.notifications().then(data => {
      if (!active) return
      setItems(data.items)
      syncNotificationCount(data.unread_count)
    }).catch(e => {
      if (active) setError(e instanceof Error ? e.message : "Could not load notifications.")
    }).finally(() => active && setLoading(false))
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (container.current && !container.current.contains(event.target as Node)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false)
    document.addEventListener("mousedown", closeOnOutsideClick)
    document.addEventListener("keydown", closeOnEscape)
    return () => {
      active = false
      document.removeEventListener("mousedown", closeOnOutsideClick)
      document.removeEventListener("keydown", closeOnEscape)
    }
  }, [open, syncNotificationCount])

  const markRead = async (item: ApiNotification) => {
    if (item.read_at || busyId !== null) return
    setBusyId(item.id)
    setError("")
    try {
      await api.markNotificationRead(item.id)
      const readAt = new Date().toISOString()
      setItems(rows => rows?.map(row => row.id === item.id ? { ...row, read_at: readAt } : row) ?? null)
      syncNotificationCount(Math.max(0, notificationCount - 1))
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not mark notification as read.")
    } finally {
      setBusyId(null)
    }
  }

  return <div ref={container} className="relative">
    <button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open} aria-haspopup="dialog" aria-label={`Notifications${notificationCount ? `, ${notificationCount} unread` : ""}`} className={`relative grid h-10 w-10 place-items-center rounded-xl ${compact ? "text-white hover:bg-white/10" : "text-slate-600 hover:bg-paper"}`}>
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 8a6 6 0 0 1 12 0c0 6 2 6 2 7H2c0-1 2-1 2-7ZM8 18h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
      {notificationCount > 0 && <span className="absolute right-0 top-0 min-w-4 rounded-full bg-red-600 px-1 text-[9px] font-bold leading-4 text-white">{notificationCount > 99 ? "99+" : notificationCount}</span>}
    </button>
    {open && <section role="dialog" aria-label="Notifications" className="absolute right-0 top-12 z-50 w-[min(92vw,24rem)] overflow-hidden rounded-2xl border border-slate-300 bg-white text-left text-ink shadow-xl">
      <header className="flex items-center justify-between border-b border-line px-4 py-3">
        <div><h2 className="font-bold">Notifications</h2><p className="text-xs text-muted">{notificationCount ? `${notificationCount} unread` : "You’re all caught up"}</p></div>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close notifications" className="grid h-9 w-9 place-items-center rounded-lg text-xl text-muted hover:bg-paper">×</button>
      </header>
      <div className="max-h-[min(70vh,28rem)] overflow-y-auto p-2">
        {loading && <p role="status" className="p-4 text-sm text-muted">Loading notifications…</p>}
        {error && <p role="alert" className="m-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {!loading && !error && items?.length === 0 && <p className="p-4 text-sm text-muted">No notifications yet.</p>}
        {items?.map(item => <article key={item.id} className={`mb-1 rounded-xl p-3 ${item.read_at ? "bg-white" : "bg-blue-50"}`}>
          <button type="button" onClick={async () => { if (!item.read_at) await markRead(item); setOpen(false); if (item.report_id) openResidentReport(item.report_id) }} className="block w-full text-left">
            <span className="flex items-start gap-2"><span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.read_at ? "bg-transparent" : "bg-blue-600"}`} /><span className="min-w-0"><b className="text-sm">{item.title}</b><span className="mt-1 block text-sm text-slate-600">{item.message}</span><span className="mt-2 block text-xs text-muted">{formatManilaDate(item.created_at)}</span></span></span>
          </button>
          {!item.read_at && <button type="button" disabled={busyId === item.id} onClick={() => void markRead(item)} className="ml-4 mt-2 text-xs font-semibold text-brand hover:underline disabled:opacity-50">{busyId === item.id ? "Marking…" : "Mark as read"}</button>}
        </article>)}
      </div>
    </section>}
  </div>
}

function AdminMobileNav({ screen, onNav, navigationLocked = false }: { screen: Screen; onNav: (s: Screen) => void; navigationLocked?: boolean }) {
  const tabs: { id: Screen; label: string; path: string }[] = [
    { id: "admin-dashboard", label: "Reports", path: "M4 6h16M4 12h16M4 18h10" },
    { id: "admin-statistics", label: "Statistics", path: "M5 20V10M12 20V4M19 20v-7" },
    { id: "admin-residents", label: "Residents", path: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20c0-3.1 2.9-5.5 6.5-5.5s6.5 2.4 6.5 5.5" },
  ]
  return (
    <nav className="flex shrink-0 border-t border-line bg-white md:hidden" aria-label="Admin navigation">
      {tabs.map((tab) => {
        const active = tab.id === screen || (tab.id === "admin-dashboard" && screen === "admin-review")
        return <button key={tab.id} disabled={navigationLocked} onClick={() => onNav(tab.id)} aria-current={active ? "page" : undefined} className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-semibold ${active ? "text-brand" : "text-muted"} ${navigationLocked ? "cursor-not-allowed opacity-40" : ""}`}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={tab.path} /></svg>{tab.label}</button>
      })}
    </nav>
  )
}

// ─── Mobile bottom nav ────────────────────────────────────────────────────────

function ResidentMobileNav({
  active,
  onNav,
  navigationLocked = false,
}: {
  active: string
  onNav: (s: Screen) => void
  navigationLocked?: boolean
}) {
  const tabs = [
    {
      id: "resident-home" as Screen,
      label: "Reports",
      icon: (
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
          <path
            d="M3 5h14M3 10h14M3 15h9"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      ),
    },
    {
      id: "resident-new" as Screen,
      label: "New",
      icon: (
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
          <path
            d="M10 4v12M4 10h12"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      ),
    },
    {
      id: "resident-profile" as Screen,
      label: "Profile",
      icon: (
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
          <circle
            cx="10"
            cy="7"
            r="3"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <path
            d="M3 17c0-3.314 3.134-6 7-6s7 2.686 7 6"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      ),
    },
  ]
  return (
    <div
      className="md:hidden flex border-t border-slate-100 bg-white shrink-0"
      style={{ boxShadow: "0 -1px 12px rgba(0,0,0,0.08)" }}
    >
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onNav(t.id)}
          disabled={navigationLocked}
          aria-current={active === t.id ? "page" : undefined}
          className={`flex-1 flex flex-col items-center justify-center gap-1 py-2.5 transition-colors relative min-h-[56px] ${navigationLocked ? "cursor-not-allowed opacity-40" : ""}`}
          style={{ color: active === t.id ? "#2357C3" : "#94A3B8" }}
        >
          {active === t.id && (
            <span
              className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full"
              style={{ background: "#2357C3" }}
            />
          )}
          {t.icon}
          <span className="text-[11px] font-semibold leading-none">
            {t.label}
          </span>
        </button>
      ))}
    </div>
  )
}

// ─── Onboarding ───────────────────────────────────────────────────────────────

function Onboarding({ onSelect }: { onSelect: (user: User) => Promise<void> }) {
  const [signup, setSignup] = useState(false)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [registrationCode, setRegistrationCode] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)

  const [adultConfirmed, setAdultConfirmed] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")
  const [busy, setBusy] = useState(false)
  const passwordChecks = passwordRuleChecks(password)
  const passwordStrong = passwordChecks.every(Boolean)
  const submit = async () => {
    setError("")
    if (
      !email.trim() ||
      !password ||
      (signup &&
        (name.trim().length < 2 ||
          password !== confirm ||
          !passwordStrong ||
          !adultConfirmed ||
          !registrationCode.trim()))
    ) {
      setError(
        !email.trim() || !password
          ? "Enter your email and password."
          : !name.trim()
            ? "Enter a name with at least 2 characters."
            : password !== confirm
              ? "Passwords do not match."
              : !passwordStrong
                ? "Meet all password strength requirements."
              : registrationCode.trim().length !== 6
          ? "Your registration could not be completed. Please visit the barangay office and contact authorized staff for assistance."
          : "You must be 18 or older to create an account.",
      )
      return
    }
    setBusy(true)
    try {
      if (signup) {
        await api.register(name.trim(), email.trim(), password, adultConfirmed, registrationCode.trim())
        setSignup(false)
        setRegistrationCode("")
        setPassword("")
        setConfirm("")
        setSuccess("Account created. Please log in with your new account.")
      } else {
        await onSelect(await api.login(email.trim(), password))
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not sign in.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="h-full overflow-y-auto grid md:grid-cols-[1fr_440px] bg-[#0f1f4a] text-white">
      <div className="hidden md:flex flex-col justify-between p-12 bg-gradient-to-br from-[#183b89] to-[#0f1f4a]">
        <div className="flex items-center gap-3">
          <CivicLogo size={40} />
          <span className="text-xl font-bold">CivicAI</span>
        </div>
        <div>
          <h1 className="text-5xl font-bold leading-tight">
            A better
            <br />
            barangay, together.
          </h1>
          <p className="mt-4 max-w-md text-white/65">
            Report community issues and follow their progress. AI can assist the
            review; barangay staff make the decisions.
          </p>
        </div>
        <p className="text-xs text-white/40">CivicAI Community Reporting</p>
      </div>
      <div className="flex flex-col justify-center px-7 py-8 md:px-10 md:py-10">
        <div className="md:hidden flex items-center gap-2 mb-8">
          <CivicLogo />
          <b>CivicAI</b>
        </div>
        <h2 className="text-2xl font-bold">
          {signup ? "Create your account" : "Welcome back"}
        </h2>
        <p className="text-sm text-white/55 mt-1">
          {signup
            ? "Sign up as a resident to report local issues."
            : "Sign in to continue to CivicAI."}
        </p>
        {success && !signup && (
          <p role="status" className="mt-4 rounded-lg bg-emerald-400/10 px-3 py-2 text-sm text-emerald-200">
            {success}
          </p>
        )}
        <div className="space-y-4 mt-7">
          {signup && <aside className="rounded-xl border border-blue-200 bg-blue-950/40 p-4 text-sm text-blue-50"><h3 className="font-bold">Resident Registration Notice</h3><p className="mt-1 leading-relaxed">Your information will be compared with the existing barangay resident records. To protect your identity, you must obtain a one-time registration code from the barangay office. Authorized staff will verify your identity before issuing your code.</p></aside>}
          {signup && (
            <label className="block text-xs text-white/65">
              Full name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
                autoComplete="name"
                className="mt-1 w-full rounded-xl px-4 py-3 bg-white/10 border border-white/40 text-sm text-white outline-none focus:ring-2 focus:ring-blue-300"
              />
            </label>
          )}
          {signup && <label className="block text-xs text-white/65">Resident registration code<input required maxLength={6} value={registrationCode} onChange={(e) => setRegistrationCode(e.target.value.toUpperCase().replace(/[^ABCDEFGHJKLMNPQRSTUVWXYZ23456789]/g, ""))} autoComplete="off" className="mt-1 w-full rounded-xl px-4 py-3 bg-white/10 border border-white/40 text-sm text-white outline-none focus:ring-2 focus:ring-blue-300" /></label>}
          <label className="block text-xs text-white/65">
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              className="mt-1 w-full rounded-xl px-4 py-3 bg-white/10 border border-white/40 text-sm text-white outline-none focus:ring-2 focus:ring-blue-300"
            />
          </label>
          <label className="block text-xs text-white/65">
            Password
            <span className="relative mt-1 block">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={signup ? "new-password" : "current-password"}
                className="w-full rounded-xl border border-white/40 bg-white/10 px-4 py-3 pr-20 text-sm text-white outline-none focus:ring-2 focus:ring-blue-300"
              />
              <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute inset-y-0 right-3 my-auto min-h-10 px-2 text-xs font-semibold text-white/80 underline underline-offset-2" aria-label={showPassword ? "Hide password" : "Show password"}>
                {showPassword ? "Hide" : "Show"}
              </button>
            </span>
          </label>
          {signup && (
            <div className="-mt-2 rounded-xl bg-white/5 p-3" aria-live="polite">
              <div className="mb-2 flex gap-1" aria-label={`Password strength: ${passwordStrong ? "strong" : passwordChecks.filter(Boolean).length >= 3 ? "medium" : "weak"}`}>
                {passwordChecks.map((passed, index) => (
                  <span key={index} className={`h-1.5 flex-1 rounded-full ${passed ? "bg-emerald-400" : "bg-white/20"}`} />
                ))}
              </div>
              <p className="text-[11px] font-semibold text-white/80">{passwordStrong ? "Strong password" : "Use at least 10 characters with uppercase, lowercase, a number, and a symbol."}</p>
            </div>
          )}
          {signup && (
            <label className="block text-xs text-white/65">
              Confirm password
              <span className="relative mt-1 block">
                <input
                  type={showConfirm ? "text" : "password"}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-white/40 bg-white/10 px-4 py-3 pr-20 text-sm text-white outline-none focus:ring-2 focus:ring-blue-300"
                />
                <button type="button" onClick={() => setShowConfirm(!showConfirm)} className="absolute inset-y-0 right-3 my-auto min-h-10 px-2 text-xs font-semibold text-white/80 underline underline-offset-2" aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}>
                  {showConfirm ? "Hide" : "Show"}
                </button>
              </span>
            </label>
          )}
          {signup && (
            <label className="flex items-start gap-2 text-xs text-white/65">
              <input
                type="checkbox"
                checked={adultConfirmed}
                onChange={(e) => setAdultConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              I confirm that I am 18 or older.
            </label>
          )}{" "}
          {error && (
            <p role="alert" className="text-sm text-red-300">
              {error}
            </p>
          )}
          <button
            disabled={busy}
            onClick={submit}
            className="min-h-12 w-full rounded-xl bg-[#2357C3] py-3.5 font-semibold text-white hover:bg-blue-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0f1f4a] disabled:opacity-50"
          >
            {busy ? "Please wait…" : signup ? "Create account" : "Log in"}
          </button>
          <p className="text-center text-sm text-white/55">
            {signup ? "Already have an account?" : "New to CivicAI?"}{" "}
            <button
              onClick={() => {
                setSignup(!signup)
                setError("")
                setSuccess("")
              }}
              className="text-white font-semibold"
            >
              {signup ? "Log in" : "Sign up"}
            </button>
          </p>
        </div>
        <p className="mt-8 text-center text-xs text-white/35">
          AI suggestions run automatically on report submission. Barangay staff
          make all final decisions.
        </p>
      </div>
    </div>
  )
}
function RecentActivity({ reports, title = "Recent updates" }: { reports: Report[]; title?: string }) {
  const activity = reports.flatMap((report) => (report.history ?? []).map((item, index) => ({
    key: `${report.reportId}-${index}`, report, item,
  }))).sort((a, b) => new Date(b.item.created_at).getTime() - new Date(a.item.created_at).getTime()).slice(0, 6)
  return <section className="rounded-2xl border border-slate-300 bg-white p-5"><h2 className="text-base font-bold text-ink">{title}</h2><p className="mt-1 text-xs text-muted">Status changes recorded in the app</p>{activity.length ? <ol className="mt-5 space-y-4">{activity.map(({ key, report, item }) => <li key={key} className="flex gap-3"><span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-brand" /><div className="min-w-0"><p className="text-sm font-semibold text-ink">{item.to_status}</p><p className="mt-0.5 line-clamp-2 text-xs text-muted">{report.id} · {report.description}</p><p className="mt-1 text-[11px] text-muted">{formatManilaDate(item.created_at, true)} · {item.actor}</p></div></li>)}</ol> : <p className="mt-5 rounded-xl bg-paper p-4 text-sm text-muted">No status updates yet.</p>}</section>
}

function ResidentHome({
  reports,
  onSelect,
  onNav,
  screen,
}: {
  reports: Report[]
  onSelect: (r: Report) => void
  onNav: (s: Screen) => void
  screen: Screen
}) {
  const myReports = reports
  const { user } = useContext(CivicContext)
  const hour = Number(new Intl.DateTimeFormat("en", { hour: "numeric", hour12: false, timeZone: "Asia/Manila" }).format(new Date()))
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"
  const [statusFilter, setStatusFilter] = useState("All")
  const visibleReports = myReports.filter((report) =>
    statusFilter === "All" || report.status === statusFilter,
  )
  const reportFilters = ["All", "Submitted", "In Review", "In Progress", "Resolved", "Rejected"]

  return (
    <div className="flex h-full">
      <ResidentSidebar screen={screen} onNav={onNav} />
      <div className="flex-1 overflow-hidden flex flex-col bg-paper">
        <WorkspaceHeader role="resident" onNav={onNav} />
        <div className="flex-1 overflow-y-auto px-4 md:px-8 py-4 md:py-6">
          <section className="mx-auto mb-6 flex max-w-7xl flex-col gap-5 rounded-3xl bg-navy p-5 text-white md:flex-row md:items-center md:justify-between md:p-8">
            <div><p className="text-sm font-medium text-white/65">{greeting}, {user?.name?.split(/\s+/)[0] ?? "Resident"}</p><h1 className="mt-1 text-2xl font-extrabold tracking-tight md:text-3xl">Your reports, in one place</h1><p className="mt-2 text-sm text-white/70">Follow updates from your barangay team.</p><button onClick={() => onNav("resident-new")} className="mt-5 min-h-11 rounded-xl bg-white px-4 py-2 text-sm font-bold text-navy hover:bg-blue-50">File a report</button></div>
            <div className="grid grid-cols-3 gap-2 md:min-w-[330px] md:gap-3">{[{ label: "Reports", value: myReports.length }, { label: "Open", value: myReports.filter((r) => isOpenStatus(r.status)).length }, { label: "Resolved", value: myReports.filter((r) => r.status === "Resolved").length }].map((item) => <div key={item.label} className="rounded-2xl bg-white/10 p-3 text-center md:p-4"><p className="text-2xl font-extrabold">{item.value}</p><p className="mt-1 text-xs text-white/65">{item.label}</p></div>)}</div>
          </section>
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter reports by status">
              {reportFilters.map((status) => <button key={status} type="button" aria-pressed={statusFilter === status} onClick={() => setStatusFilter(status)} className={`min-h-10 rounded-full border px-4 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${status === "All" ? (statusFilter === status ? "border-brand bg-brand text-white" : "border-line bg-white text-muted hover:border-brand/40 hover:text-brand") : `${STATUS_STYLES[status as Status]} border-transparent ${statusFilter === status ? "ring-2 ring-brand/30" : "opacity-80 hover:opacity-100"}`}`}>{status}</button>)}
            </div>
            <span className="text-xs text-slate-500">
              Showing {visibleReports.length} of {myReports.length}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleReports.length === 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center md:col-span-2 xl:col-span-3">
                <p className="text-sm font-semibold text-slate-700">
                  {myReports.length === 0 ? "No reports yet" : "No reports match this filter"}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {myReports.length === 0 ? "Use 'File a Report' to submit a new report." : "Choose another status to see more reports."}
                </p>
              </div>
            )}
            {visibleReports.map((r) => (
              <button
                key={r.id}
                onClick={() => {
                  onSelect(r)
                  onNav("resident-detail")
                }}
                className="text-left bg-white border border-slate-300 rounded-2xl overflow-hidden hover:shadow-lg hover:border-[#2357C3]/40 transition-all"
                style={{ borderLeft: `4px solid ${STATUS_ACCENT[r.status]}` }}
              >
                {r.photo && <img src={r.photo} alt="Photo attached to this report" loading="lazy" className="h-36 w-full object-cover" />}
                <div
                  style={{ height: 3, background: STATUS_ACCENT[r.status] }}
                />
                <div className="p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                        <CategoryIcon category={r.category} size={16} />
                      </div>
                      <div>
                        <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide">
                          {r.reviewed ? r.category : "Awaiting review"}
                        </p>
                        <p className="text-[10px] text-slate-400">{r.id}</p>
                      </div>
                    </div>
                    <StatusPill status={r.status} />
                  </div>
                  <p className="text-sm text-slate-700 line-clamp-2 leading-snug mb-3">
                    {r.description}
                  </p>
                  <div className="flex items-center justify-between pt-2.5 border-t border-slate-50">
                    <span className="flex items-center gap-1 text-[11px] text-slate-400">
                      <PinIcon />
                      {r.location}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {formatManilaDate(r.submittedAt, true)}
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>
          </div>
          <RecentActivity reports={myReports} />
          </div>
        </div>

        <ResidentMobileNav active="resident-home" onNav={onNav} />
      </div>
    </div>
  )
}

// ─── Resident: New Report ─────────────────────────────────────────────────────

function ResidentNew({
  onNav,
  onSubmit,
  screen,
  initialLocation,
}: {
  onNav: (s: Screen) => void
  onSubmit: (
    description: string,
    location: string,
    photo: File | null,
  ) => Promise<void>
  screen: Screen
  initialLocation?: string | null
}) {
  const { addressOptions, addressOptionsReady, addressOptionsError } = useContext(CivicContext)
  const [desc, setDesc] = useState("")
  const [loc, setLoc] = useState(initialLocation ?? "")
  const [photo, setPhoto] = useState<File | null>(null)

  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [photoValidationError, setPhotoValidationError] = useState("")
  const [photoChecking, setPhotoChecking] = useState(false)
  const photoValidationId = useRef(0)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    if (!photo) {
      setPhotoUrl(null)
      return
    }
    const url = URL.createObjectURL(photo)
    setPhotoUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [photo])

  const selectPhoto = async (selected: File | null) => {
    const validationId = ++photoValidationId.current
    setPhoto(selected)
    setPhotoValidationError("")
    setPhotoChecking(false)
    if (!selected) return
    if (selected.size > MAX_REPORT_PHOTO_BYTES) {
      setPhotoValidationError("Photo must be 5 MB or less.")
      return
    }

    setPhotoChecking(true)
    try {
      const image = await createImageBitmap(selected)
      const pixelCount = image.width * image.height
      image.close()
      if (validationId !== photoValidationId.current) return
      if (pixelCount > MAX_REPORT_PHOTO_PIXELS) {
        setPhotoValidationError("Photo dimensions must be 12 megapixels or less.")
      }
    } catch {
      if (validationId === photoValidationId.current) {
        setPhotoValidationError("Choose a readable JPG, PNG, or WebP image.")
      }
    } finally {
      if (validationId === photoValidationId.current) setPhotoChecking(false)
    }
  }

  const canSubmit =
    desc.trim().length > 0 &&
    loc.trim().length > 0 &&
    !photoValidationError &&
    !photoChecking &&
    !busy
  const hasDraft = Boolean(desc.trim() || loc.trim() || photo)
  useEffect(() => {
    if (!hasDraft) return
    const warnBeforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = "" }
    window.addEventListener("beforeunload", warnBeforeUnload)
    return () => window.removeEventListener("beforeunload", warnBeforeUnload)
  }, [hasDraft])
  const guardedNav = (next: Screen) => {
    if (hasDraft && next !== screen && !window.confirm("Leave this report draft? The information you entered will be lost.")) return
    onNav(next)
  }
  const submit = async () => {
    setError("")
    if (!desc.trim() || !loc.trim() || photoValidationError || photoChecking) return
    if (!window.confirm("Submit this report? After submission, it becomes an official report and cannot be deleted from your account.")) return
    setBusy(true)
    try {
      await onSubmit(desc.trim(), loc.trim(), photo)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit report.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex h-full">
      <ResidentSidebar screen={screen} onNav={guardedNav} />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
        <WorkspaceHeader role="resident" onNav={guardedNav} />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6 md:px-8">
        <div className="mx-auto max-w-2xl space-y-5 rounded-3xl border border-slate-300 bg-white p-5 shadow-sm md:p-8">
          <h1 className="text-xl font-bold">New Report</h1>
          <p className="text-sm text-slate-500">
            Submit a community issue for barangay staff to review.
          </p>
          <div>
            <span className="block text-xs font-semibold uppercase text-slate-600">Photo (optional)</span>
            <label className="mt-2 flex h-16 w-full cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-400 bg-paper px-3 py-2 text-center text-sm font-semibold text-brand hover:border-brand hover:bg-brand-soft focus-within:ring-2 focus-within:ring-brand md:h-20 md:px-4">
              {photo ? "Change photo" : "Choose photo"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const selected = e.currentTarget.files?.[0] ?? null
                e.currentTarget.value = ""
                void selectPhoto(selected)
              }}
                className="sr-only"
            />
            </label>
            <span className="mt-1 text-xs font-normal text-muted">One JPG, PNG, or WebP photo. Maximum 5 MB and 12 megapixels.</span>
            {photoChecking && <p role="status" className="mt-2 text-xs text-muted">Checking photo…</p>}
            {photo && !photoChecking && !photoValidationError && <p role="status" className="mt-2 text-xs text-emerald-700">Photo checked and ready to upload with your report.</p>}
            {photoValidationError && <p role="alert" className="mt-2 text-xs font-semibold text-red-700">{photoValidationError}</p>}
          </div>
          {photo && (
            <div className="flex items-center gap-3">
              {photoUrl && <ReportPhoto
                src={photoUrl}
                alt="Selected report"
                buttonClassName="block w-32 shrink-0 cursor-zoom-in rounded-xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/40"
                imageClassName="h-24 w-32 rounded-xl object-cover"
              />}
              <button
                type="button"
                onClick={() => void selectPhoto(null)}
                className="min-h-11 rounded-lg px-3 text-sm font-semibold text-red-700 underline underline-offset-2"
              >
                Remove photo
              </button>
            </div>
          )}
          <label className="block text-xs font-semibold text-slate-500 uppercase">
            Description *
            <textarea
              maxLength={2000}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              rows={5}
              placeholder="Describe what happened, where, and any safety concerns."
              className="mt-2 max-h-64 min-h-32 w-full resize-y overflow-y-auto rounded-xl border border-slate-400 px-4 py-3 text-sm leading-6 normal-case outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-200"
            />
            <span className="text-xs text-slate-400">{desc.length}/2000</span>
          </label>
          <label className="block text-xs font-semibold text-slate-500 uppercase">
            Incident location *
            {addressOptionsError ? <input required maxLength={255} value={loc} onChange={(e) => setLoc(e.target.value)} placeholder="Enter where the issue occurred" className="input mt-2 w-full normal-case" /> : <select required disabled={!addressOptionsReady || addressOptions.length === 0} value={loc} onChange={(e) => setLoc(e.target.value)} className="input mt-2 w-full normal-case disabled:cursor-wait disabled:opacity-60">
              <option value="" disabled>{addressOptionsReady ? "Choose an incident location" : "Loading locations…"}</option>
              {loc && !addressOptions.includes(loc) && <option value={loc}>{loc}</option>}
              {addressOptions.map(address => <option key={address} value={address}>{address}</option>)}
            </select>}
            <span className="mt-1 block text-xs font-normal normal-case text-muted">This is the issue location for this report. It does not change your official registered address.</span>
            {addressOptionsError && <span className="mt-1 block text-xs font-normal normal-case text-amber-700">Official location choices could not load. You can still enter the incident location.</span>}
            {!addressOptionsError && addressOptionsReady && addressOptions.length === 0 && <span role="alert" className="mt-1 block text-xs font-normal normal-case text-amber-700">No official locations are available.</span>}
          </label>
          <div className="rounded-xl bg-indigo-50 border border-indigo-100 p-4 text-sm text-indigo-800">
            AI suggestions start automatically after submission when enabled.
            Barangay staff review every suggestion and make the final decision.
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <button
            disabled={!canSubmit}
            onClick={() => void submit()}
            className="min-h-12 rounded-xl bg-[#2357C3] px-8 py-3.5 text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-slate-400"
          >
            {busy ? "Submitting…" : "Submit Report"}
          </button>
        </div>
      </div>
      <ResidentMobileNav active="resident-new" onNav={guardedNav} />
      </div>
    </div>
  )
}
function ResidentPhotoRetry({
  report,
  onRetry,
}: {
  report: Report
  onRetry: (reportId: number, photo: File) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const canRetry =
    report.status !== "Resolved" &&
    report.status !== "Rejected" &&
    report.aiStatus !== "running" &&
    (Boolean(report.photoHint) ||
      (!report.photo && report.aiStatus === "failed"))
  if (!canRetry) return null
  const submit = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError("")
    try {
      await onRetry(report.reportId, file)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not upload this photo.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      <p>
        {report.photoHint ||
          "The report photo did not upload. You can retry the upload here."}
      </p>
      <label className="mt-3 inline-flex cursor-pointer items-center rounded-lg bg-amber-800 px-4 py-2 text-sm font-semibold text-white">
        {busy
          ? "Uploading and retrying AI…"
          : report.photo
            ? "Replace photo"
            : "Add photo"}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={busy}
          className="sr-only"
          onChange={(e) => {
            void submit(e.target.files?.[0])
            e.currentTarget.value = ""
          }}
        />
      </label>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  )
}
function ResidentAI({
  report,
  onNav,
  onRetryPhoto,
  screen,
}: {
  report: Report
  onNav: (s: Screen) => void
  onRetryPhoto: (reportId: number, photo: File) => Promise<void>
  screen: Screen
}) {
  return (
    <div className="flex h-full">
      <ResidentSidebar screen={screen} onNav={onNav} />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
        <WorkspaceHeader role="resident" onNav={onNav} />
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-xl rounded-2xl border border-emerald-100 bg-emerald-50 p-6">
          <h1 className="text-2xl font-bold text-slate-900">
            Report submitted
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Reference: <b>{report.id}</b>
          </p>
          <p className="mt-4 text-sm text-slate-700">
            Your report is saved. AI suggestions will be generated automatically
            for barangay staff to review. Staff make the final decision. You can
            track status updates from My Reports.
          </p>
          <ResidentPhotoRetry report={report} onRetry={onRetryPhoto} />
          <button
            onClick={() => onNav("resident-home")}
            className="mt-6 rounded-xl bg-[#2357C3] px-5 py-3 text-sm font-semibold text-white"
          >
            Back to My Reports
          </button>
        </div>
        </div>
                <ResidentMobileNav active="resident-home" onNav={onNav} />
      </div>
    </div>
  )
}
const STATUS_STEPS: Status[] = [
  "Submitted",
  "In Review",
  "In Progress",
  "Resolved",
  "Rejected",
]
function ResidentDetail({
  report,
  onBack,
  onNav,
  onRetryPhoto,
  screen,
}: {
  report: Report
  onBack: () => void
  onNav: (s: Screen) => void
  onRetryPhoto: (reportId: number, photo: File) => Promise<void>
  screen: Screen
}) {
  const currentStepIdx = STATUS_STEPS.indexOf(report.status)
  const history = report.history ?? []
  const staffComments = report.adminComments ?? []
  return (
    <div className="flex h-full">
      <ResidentSidebar screen={screen} onNav={onNav} navigationLocked />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
        <WorkspaceHeader role="resident" onNav={onNav} />
        <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-5 md:px-8 py-5 border-b border-slate-300 flex items-center gap-3">
          <button type="button" onClick={onBack} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-slate-400 bg-white px-4 text-sm font-semibold text-slate-800 shadow-sm transition hover:border-brand hover:bg-brand-soft hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand" aria-label="Back to My Reports">
            <span aria-hidden="true" className="text-lg leading-none">←</span><span className="hidden sm:inline">Back to My Reports</span>
          </button>
          <div className="flex-1">
            <p className="text-xs text-slate-500">
              {report.id} ·{" "}
              {report.reviewed ? report.category : "Awaiting review"}
            </p>
            <h1 className="text-lg font-bold">{report.location}</h1>
          </div>
          <StatusPill status={report.status} />
        </div>
        <div className="grid max-w-4xl grid-cols-1 gap-6 p-5 md:grid-cols-2 md:p-8">
          <div className="space-y-4">
            {report.photo && (
              <ReportPhoto src={report.photo} alt="Photo attached to report" />
            )}
            <div className="rounded-2xl border border-slate-300 bg-slate-50 p-4">
              <b className="text-xs uppercase text-slate-400">Description</b>
              <p className="mt-2 text-sm text-slate-700">
                {report.description}
              </p>
              <p className="mt-3 text-xs text-slate-500">
                <PinIcon /> {report.location}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Submitted {formatManilaDate(report.submittedAt)}
              </p>
            </div>
            <ResidentPhotoRetry report={report} onRetry={onRetryPhoto} />
          </div>
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-300 bg-slate-50 p-5">
              <p className="mb-5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                Status history
              </p>
              {history.length ? (
                history.map((item, i) => (
                  <div
                    key={`${item.created_at}-${i}`}
                    className="border-l-2 border-blue-200 pb-5 pl-4"
                  >
                    <p className="text-sm font-semibold text-slate-800">
                      {item.to_status}
                    </p>
                    <p className="text-xs text-slate-500">
                      {formatManilaDate(item.created_at)} · {item.actor}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-sm text-slate-500">No status changes yet.</p>
              )}
              {report.reviewed && (
                <p className="mt-2 border-t pt-4 text-sm text-slate-600">
                  Reviewed category: <b>{report.category}</b> · Priority:{" "}
                  <b>{report.priority}</b>
                </p>
              )}
            </div>
            <section
              aria-labelledby="staff-comments-title"
              className="rounded-2xl border border-blue-300 bg-blue-50/60 p-5"
            >
              <h2
                id="staff-comments-title"
                className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500"
              >
                Updates from staff
              </h2>
              {staffComments.length ? (
                <div className="space-y-3">
                  {staffComments.map((item) => (
                    <article
                      key={item.id}
                      className="rounded-xl border border-blue-300 bg-white p-4"
                    >
                      <p className="text-xs font-semibold text-slate-600">
                        {item.author} · {formatManilaDate(item.createdAt)}
                      </p>
                      <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">
                        {item.text}
                      </p>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-500">No staff comments yet.</p>
              )}
            </section>
          </div>
        </div>
        </div>
        <ResidentMobileNav active="resident-home" onNav={onNav} navigationLocked />
      </div>
    </div>
  )
}
function ResidentProfile({ reports, onNav, screen, user }: { reports: Report[]; onNav: (s: Screen) => void; screen: Screen; user: User }) {
  const resolved = reports.filter(report => report.status === "Resolved").length
  const [passwordDirty, setPasswordDirty] = useState(false)
  const guardedNav = (next: Screen) => {
    if (passwordDirty && next !== screen && !window.confirm("Leave this password form? The information you entered will be lost.")) return
    onNav(next)
  }
  return (
    <div className="flex h-full">
      <ResidentSidebar screen={screen} onNav={guardedNav} />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
        <WorkspaceHeader role="resident" onNav={guardedNav} />
        <section className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
          <div className="mx-auto max-w-5xl space-y-5">
            <h1 className="h-title">My Profile</h1>
            <div className="grid gap-5 md:grid-cols-[0.9fr_1.1fr]">
            <section className="rounded-2xl border border-slate-300 bg-blue-50/70 p-6">
                <p className="text-lg font-semibold">{user.name}</p>
                <p className="mt-1 text-sm text-slate-600">{user.email}</p>
                <p className="mt-3 text-xs text-slate-500 capitalize">{user.role}</p>
                <div className="mt-6 grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-slate-300 bg-white/85 p-4"><p className="text-2xl font-extrabold text-blue-700">{reports.length}</p><p className="text-xs text-muted">Reports filed</p></div>
                  <div className="rounded-xl border border-slate-300 bg-emerald-50 p-4"><p className="text-2xl font-extrabold text-emerald-700">{resolved}</p><p className="text-xs text-muted">Resolved</p></div>
                </div>
                <button onClick={() => onNav("onboarding")} className="mt-5 min-h-11 rounded-xl border border-red-200 px-4 font-semibold text-red-700 hover:bg-red-50">Sign out</button>
              </section>
              <section className="rounded-2xl border border-slate-300 bg-emerald-50/60 p-6">
                <h2 className="text-sm font-semibold text-slate-800">Official registered address</h2>
                <p className="mt-2 rounded-xl border border-slate-300 bg-white/85 p-4 text-sm text-ink">{user.permanent_address || "Not provided"}</p>
                <p className="mt-3 text-sm leading-relaxed text-slate-600">This address is part of your barangay registry record. To request a change, contact authorized barangay staff.</p>
                <p className="mt-3 text-xs text-muted">You can enter a separate incident location each time you file a report.</p>
              </section>
            </div>
            <section className="rounded-2xl border border-slate-300 bg-violet-50/60 p-6">
              <PasswordChangeForm compact onDirtyChange={setPasswordDirty} />
            </section>
          </div>
        </section>
        <ResidentMobileNav active="resident-profile" onNav={guardedNav} />
      </div>
    </div>
  )
}function AdminDashboard({
  reports,
  onSelect,
  onNav,
  screen,
}: {
  reports: Report[]
  onSelect: (r: Report) => void
  onNav: (s: Screen) => void
  screen: Screen
}) {
  const [statusFilter, setStatusFilter] = useState("All")
  const [categoryFilter, setCategoryFilter] = useState("All")
  const [priorityFilter, setPriorityFilter] = useState("All")
  const [search, setSearch] = useState("")
  const [urgentFirst, setUrgentFirst] = useState(false)

  const counts = {
    open: reports.filter((r) => isOpenStatus(r.status)).length,
    urgent: reports.filter((r) => effectivePriority(r) === "Urgent").length,
    resolved: reports.filter((r) => r.status === "Resolved").length,
    needsReview: reports.filter((r) => !r.reviewed).length,
  }
  const filtered = reports
    .filter((r) => {
      const matchStatus =
        statusFilter === "All" || r.status as string === statusFilter
      const matchCategory =
        categoryFilter === "All" || effectiveCategory(r) === categoryFilter
      const matchPriority =
        priorityFilter === "All" || effectivePriority(r) === priorityFilter
      const matchSearch =
        search === "" ||
        r.description.toLowerCase().includes(search.toLowerCase()) ||
        r.location.toLowerCase().includes(search.toLowerCase()) ||
        r.id.toLowerCase().includes(search.toLowerCase()) ||
        r.resident.toLowerCase().includes(search.toLowerCase())
      return matchStatus && matchCategory && matchPriority && matchSearch
    })
    .sort((a, b) => {
      if (urgentFirst) {
        const rank: Record<Priority, number> = {
          Urgent: 4,
          High: 3,
          Medium: 2,
          Low: 1,
        }
        const difference =
          (rank[effectivePriority(b) ?? "Low"] ?? 0) -
          (rank[effectivePriority(a) ?? "Low"] ?? 0)
        if (difference) return difference
      }
      return b.reportId - a.reportId
    })

  const hasActiveFilters =
    statusFilter !== "All" ||
    categoryFilter !== "All" ||
    priorityFilter !== "All" ||
    search !== "" ||
    urgentFirst

  const statusOptions = [
    "All",
    "Submitted",
    "In Review",
    "In Progress",
    "Resolved",
    "Rejected",
  ]
  const categoryOptions = ["All", ...CATEGORIES]
  const priorityOptions = ["All", "Low", "Medium", "High", "Urgent"]

  return (
    <div className="flex h-full">
      <AdminSidebar screen={screen} onNav={onNav} />
      <div className="flex-1 overflow-hidden flex flex-col bg-paper">
        <WorkspaceHeader role="admin" onNav={onNav} />
        <div className="shrink-0 border-b border-line bg-white px-4 py-4 md:hidden">
          <h1 className="text-lg font-extrabold text-ink">Reports dashboard</h1>
          <div className="mt-3 grid grid-cols-3 gap-2">{[{ label: "Open", value: counts.open }, { label: "Urgent", value: counts.urgent }, { label: "Resolved", value: counts.resolved }].map((item) => <div key={item.label} className="rounded-xl bg-paper p-3"><p className="text-xl font-extrabold text-ink">{item.value}</p><p className="mt-0.5 text-xs text-muted">{item.label}</p></div>)}</div>
        </div>
        {/* Desktop header */}
        <div className="hidden md:block bg-white border-b border-slate-300 shrink-0">
          <div className="px-8 py-5 flex items-center justify-between">
            <div>
              <h1 className="text-xl font-bold text-slate-900">
                Reports Dashboard
              </h1>
              <p className="text-sm text-slate-500 mt-0.5">
                Barangay reports · {filtered.length} shown
              </p>
            </div>
            {counts.needsReview > 0 && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200">
                <span className="w-2 h-2 rounded-full bg-amber-400" />
                <span className="text-xs font-semibold text-amber-700">
                  {counts.needsReview} awaiting admin review
                </span>
              </div>
            )}
          </div>
          <div className="grid grid-cols-4 gap-4 px-8 pb-5">
            {[
              {
                label: "Open Reports",
                value: counts.open,
                color: "#2357C3",
                bg: "#EFF4FF",
                border: "#2357C3",
              },
              {
                label: "Urgent",
                value: counts.urgent,
                color: "#DC2626",
                bg: "#FEF2F2",
                border: "#DC2626",
              },
              {
                label: "Resolved",
                value: counts.resolved,
                color: "#059669",
                bg: "#ECFDF5",
                border: "#059669",
              },
              {
                label: "Awaiting Admin Review",
                value: counts.needsReview,
                color: "#6366F1",
                bg: "#EEF2FF",
                border: "#6366F1",
              },
            ].map((c) => (
              <div
                key={c.label}
                className="rounded-2xl p-4 flex items-center gap-4 shadow-sm"
                style={{
                  background: c.bg,
                  borderLeft: `4px solid ${c.border}`,
                }}
              >
                <p className="text-3xl font-bold" style={{ color: c.color }}>
                  {c.value}
                </p>
                <p className="text-sm font-semibold text-slate-600 leading-tight">
                  {c.label}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Search + filters */}
        <div className="px-4 md:px-8 py-3 bg-white border-b border-slate-300 shrink-0 space-y-2.5">
          {/* Search row */}
          <div className="flex gap-2">
            <div className="relative flex-1">
              <svg
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                width="14"
                height="14"
                viewBox="0 0 14 14"
                fill="none"
              >
                <circle
                  cx="6"
                  cy="6"
                  r="4.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <path
                  d="M9.5 9.5L12 12"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search reports, residents, locations..."
                className="w-full rounded-xl border border-slate-400 pl-9 pr-4 py-2.5 text-sm text-slate-800 placeholder:text-slate-400 bg-white focus:outline-none focus:border-[#2357C3] focus:ring-2 focus:ring-[#2357C3]/10 transition-all"
              />
            </div>
            {hasActiveFilters && (
              <button
                onClick={() => {
                  setStatusFilter("All")
                  setCategoryFilter("All")
                  setPriorityFilter("All")
                  setSearch("")
                  setUrgentFirst(false)
                }}
                className="px-3 py-2 rounded-xl text-xs font-semibold border border-slate-400 text-slate-600 hover:bg-slate-50 whitespace-nowrap transition-all shrink-0"
              >
                Reset
              </button>
            )}
          </div>
          {/* Dropdown filters */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            {[
              {
                label: "Status",
                allLabel: "All statuses",
                options: statusOptions,
                value: statusFilter,
                set: setStatusFilter,
                activeColor: "#2357C3",
              },
              {
                label: "Category",
                allLabel: "All categories",
                options: categoryOptions,
                value: categoryFilter,
                set: setCategoryFilter,
                activeColor: "#6366F1",
              },
              {
                label: "Priority",
                allLabel: "All priorities",
                options: priorityOptions,
                value: priorityFilter,
                set: setPriorityFilter,
                activeColor: "#D97706",
              },
            ].map(({ label, allLabel, options, value, set, activeColor }) => {
              const isActive = value !== "All"
              return (
                <div
                  key={label}
                  className="relative rounded-xl border transition-all"
                  style={{
                    borderColor: isActive ? activeColor : "#9CA3AF",
                    background: isActive ? `${activeColor}10` : "#F8FAFC",
                  }}
                >
                  <label
                    htmlFor={`admin-${label.toLowerCase()}-filter`}
                    className="absolute left-3 top-1.5 text-[9px] font-bold uppercase tracking-wide pointer-events-none"
                    style={{ color: isActive ? activeColor : "#94A3B8" }}
                  >
                    {label}
                  </label>
                  <select
                    id={`admin-${label.toLowerCase()}-filter`}
                    value={value}
                    onChange={(event) => set(event.target.value)}
                    className="w-full appearance-none bg-transparent pl-3 pr-9 pt-4 pb-1.5 text-xs font-bold focus:outline-none cursor-pointer"
                    style={{ color: isActive ? activeColor : "#475569" }}
                  >
                    {options.map((option) => (
                      <option key={option} value={option}>
                        {option === "All" ? allLabel : option}
                      </option>
                    ))}
                  </select>
                  <svg
                    className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    width="12"
                    height="12"
                    viewBox="0 0 12 12"
                    fill="none"
                  >
                    <path
                      d="m3 4.5 3 3 3-3"
                      stroke={isActive ? activeColor : "#94A3B8"}
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>
              )
            })}
          </div>
          <label className="flex min-h-11 items-center gap-2 text-xs font-medium text-slate-600">
            <input
              type="checkbox"
              checked={urgentFirst}
              onChange={(event) => setUrgentFirst(event.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-[#2357C3] focus:ring-[#2357C3]"
            />
            Sort by priority (urgent first)
          </label>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 md:px-8 py-4">
          <div className="grid min-w-0 items-start gap-5 2xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0 space-y-2.5">
          {/* Desktop column headers */}
          <div
            className="hidden xl:grid gap-4 items-center px-4 py-2 text-[11px] font-semibold text-slate-400 uppercase tracking-wide"
            style={{ gridTemplateColumns: "160px 1fr 160px 80px 110px 130px" }}
          >
            <span>ID / Category</span>
            <span>Description</span>
            <span>Location</span>
            <span>Priority</span>
            <span>Status</span>
            <span>Resident</span>
          </div>

          {filtered.length === 0 && (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center mb-4">
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                  <path
                    d="M3 6h14M3 10h14M3 14h9"
                    stroke="#94A3B8"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
              </div>
              <p className="text-sm font-semibold text-slate-600">
                {reports.length === 0
                  ? "No reports have been submitted yet"
                  : "No reports match this filter"}
              </p>
              {reports.length > 0 && (
                <button
                  onClick={() => {
                    setStatusFilter("All")
                    setCategoryFilter("All")
                    setPriorityFilter("All")
                    setSearch("")
                    setUrgentFirst(false)
                  }}
                  className="text-xs text-[#2357C3] mt-2 font-medium"
                >
                  Clear filters
                </button>
              )}
            </div>
          )}

          {filtered.map((r) => (
            <button
              key={r.id}
              onClick={() => {
                onSelect(r)
                onNav("admin-review")
              }}
              className="w-full text-left bg-white border border-slate-300 rounded-2xl overflow-hidden hover:border-[#2357C3]/50 hover:shadow-md transition-all"
              style={{
                borderLeft: `4px solid ${
                  r.reviewed ? PRIORITY_ACCENT[r.priority] : "#CBD5E1"
                }`,
              }}
            >
              {/* Mobile */}
              <div className="xl:hidden p-4">
                <div className="flex items-start justify-between mb-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                      <CategoryIcon category={r.category} size={16} />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{
                            background: r.reviewed
                              ? PRIORITY_ACCENT[r.priority]
                              : "#94A3B8",
                          }}
                        />
                        <p className="text-xs font-semibold text-slate-700">
                          {r.reviewed
                            ? r.category
                            : (r.aiCategory ?? "Awaiting review")}
                        </p>
                      </div>
                      <p className="text-[10px] text-slate-400">{r.id}</p>
                    </div>
                  </div>
                  <div className="flex gap-1.5 flex-wrap justify-end">
                    {!r.reviewed && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded border border-indigo-200 text-indigo-700 bg-indigo-100 font-semibold">
                        Review
                      </span>
                    )}
                    {r.reviewed ? (
                      <PriorityPill priority={r.priority} />
                    ) : r.aiPriority ? (
                      <span className="text-[10px] font-semibold text-indigo-700">
                        AI · {r.aiPriority}
                      </span>
                    ) : (
                      <span className="text-xs text-slate-500">Not set</span>
                    )}
                    <StatusPill status={r.status} />
                    {r.needsVerification && (
                      <span className="text-[10px] font-semibold text-amber-800">
                        Verify
                      </span>
                    )}
                  </div>
                </div>
                <p className="text-xs text-slate-600 line-clamp-1 mb-2">
                  {r.description}
                </p>
                <div className="flex items-center justify-between pt-2 border-t border-slate-50">
                  <span className="flex items-center gap-1 text-[11px] text-slate-400">
                    <PinIcon />
                    {r.location}
                  </span>
                  <span className="text-[11px] text-slate-500 font-medium">
                    {r.resident}
                  </span>
                </div>
              </div>
              {/* Desktop table row */}
              <div
                className="hidden xl:grid gap-4 items-center px-4 py-3.5"
                style={{
                  gridTemplateColumns: "160px 1fr 160px 80px 110px 130px",
                }}
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                    <CategoryIcon category={r.category} size={15} />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-slate-700">
                      {r.reviewed
                        ? r.category
                        : (r.aiCategory ?? "Awaiting review")}
                    </p>
                    <p className="text-[10px] text-slate-400">{r.id}</p>
                  </div>
                </div>
                <div>
                  <p className="text-sm text-slate-700 line-clamp-1">
                    {r.description}
                  </p>
                  {!r.reviewed && (
                    <span className="inline-flex items-center gap-0.5 mt-0.5 text-[10px] px-1.5 py-0.5 rounded border border-indigo-200 text-indigo-700 bg-indigo-100 font-semibold">
                      ✦ Needs review
                      {r.aiPriority ? ` · AI ${r.aiPriority}` : ""}
                    </span>
                  )}
                  {r.needsVerification && (
                    <span className="ml-1 inline-flex mt-0.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold">
                      AI needs verification
                    </span>
                  )}
                </div>
                <span className="flex items-center gap-1 text-xs text-slate-500 truncate">
                  <PinIcon />
                  <span className="truncate">{r.location}</span>
                </span>
                {r.reviewed ? (
                  <PriorityPill priority={r.priority} />
                ) : r.aiPriority ? (
                  <span className="text-xs font-semibold text-indigo-700">
                    AI · {r.aiPriority}
                  </span>
                ) : (
                  <span className="text-xs text-slate-500">Not set</span>
                )}
                <StatusPill status={r.status} />
                <span className="text-xs text-slate-600 font-medium truncate">
                  {r.resident}
                </span>
              </div>
            </button>
          ))}
        </div>
          <div className="mt-5 2xl:hidden"><RecentActivity reports={reports} /></div>
          <aside className="sticky top-4 hidden 2xl:block"><RecentActivity reports={reports} /></aside>
          </div>
        </div>
        <AdminMobileNav screen={screen} onNav={onNav} />
      </div>
    </div>
  )
}

// ─── Admin: Statistics ────────────────────────────────────────────────────────

function AdminStatistics({
  reports,
  onNav,
  screen,
}: {
  reports: Report[]
  onNav: (s: Screen) => void
  screen: Screen
}) {
  const categoryColors: Record<Category, string> = {
    Infrastructure: "#2563EB",
    "Public Safety": "#DC2626",
    Sanitation: "#0891B2",
    Environment: "#059669",
    "Public Spaces": "#7C3AED",
    Other: "#64748B",
  }
  const verifiedReports = reports.filter(report => !report.isSynthetic)
  const total = verifiedReports.length
  const resolved = verifiedReports.filter(
    (report) => report.status === "Resolved",
  ).length
  const active = verifiedReports.filter((report) => isOpenStatus(report.status)).length
  const urgent = verifiedReports.filter(
    (report) => effectivePriority(report) === "Urgent",
  ).length
  const aiReviewed = verifiedReports.filter(
    (report) => report.aiStatus === "done" && report.reviewed,
  )

  const overrides = aiReviewed.filter(
    (report) =>
      report.category !== report.aiCategory ||
      report.priority !== report.aiPriority,
  ).length

  const resolutionRate = total ? Math.round((resolved / total) * 100) : 0

  const reviewRate = aiReviewed.length
    ? Math.round((overrides / aiReviewed.length) * 100)
    : 0

  const statusData = ([
    "Submitted",
    "In Review",
    "In Progress",
    "Resolved",
    "Rejected",
  ] as Status[]).map((status) => ({
    label: status,
    value: verifiedReports.filter((report) => report.status === status).length,
    color: STATUS_ACCENT[status],
  }))
  const categoryData = CATEGORIES.map((category) => ({
    label: category,
    value: verifiedReports.filter((report) => effectiveCategory(report) === category)
      .length,
    color: categoryColors[category],
  }))
  const priorityData = (["Low", "Medium", "High", "Urgent"] as Priority[]).map(
    (priority) => ({
      label: priority,
      value: verifiedReports.filter((report) => effectivePriority(report) === priority)
        .length,
      color: PRIORITY_ACCENT[priority],
    }),
  )
  const maxCategory = Math.max(...categoryData.map((item) => item.value), 1)

  return (
    <div className="flex h-full">
      <AdminSidebar screen={screen} onNav={onNav} />
      <div className="flex-1 overflow-hidden flex flex-col bg-paper">
        <WorkspaceHeader role="admin" onNav={onNav} />
        <div className="shrink-0 border-b border-slate-300 bg-white px-5 md:px-8 py-5">
          <div className="mx-auto flex w-full max-w-6xl items-center gap-4">
            <div>
              <h1 className="text-xl font-bold text-slate-900">
                Statistics Dashboard
              </h1>
              <p className="text-sm text-slate-500 mt-0.5">
                Live overview of community reports.
              </p>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 md:px-8 py-5 md:py-6">
          <div className="mx-auto w-full max-w-6xl space-y-5">
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 md:gap-4">
              {[
                {
                  label: "Total reports",
                  value: total,
                  detail: `${active} currently active`,
                  color: "#2357C3",
                  bg: "#EFF4FF",
                },
                {
                  label: "Resolution rate",
                  value: `${resolutionRate}%`,
                  detail: `${resolved} reports resolved`,
                  color: "#059669",
                  bg: "#ECFDF5",
                },
                {
                  label: "AI override rate",
                  value: `${reviewRate}%`,
                  detail: `${overrides} overrides / ${aiReviewed.length} reviewed`,
                  color: "#6366F1",
                  bg: "#EEF2FF",
                },
                {
                  label: "Urgent reports",
                  value: urgent,
                  detail:
                    urgent === 1 ? "Requires attention" : "Require attention",
                  color: "#DC2626",
                  bg: "#FEF2F2",
                },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-2xl border border-white p-4 md:p-5 shadow-sm"
                  style={{ background: stat.bg }}
                >
                  <p className="text-[10px] md:text-xs font-bold uppercase tracking-wide text-slate-500">
                    {stat.label}
                  </p>
                  <p
                    className="text-2xl md:text-3xl font-bold mt-2"
                    style={{ color: stat.color }}
                  >
                    {stat.value}
                  </p>
                  <p className="text-[11px] md:text-xs text-slate-500 mt-1">
                    {stat.detail}
                  </p>
                </div>
              ))}
            </div>

            {total === 0 ? (
              <div role="status" className="rounded-2xl border border-slate-300 bg-white px-6 py-12 text-center shadow-sm">
                <h2 className="text-lg font-bold text-ink">No reports yet</h2>
                <p className="mt-2 text-sm text-muted">Statistics will appear here after residents submit reports.</p>
              </div>
            ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="rounded-2xl border border-blue-300 bg-blue-50/60 p-5 shadow-sm">
                <div className="flex items-center justify-between mb-5">
                  <div>
                    <h2 className="text-sm font-bold text-slate-800">
                      Reports by Status
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Current workflow distribution
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-slate-500">
                    {total} total
                  </span>
                </div>
                <div className="space-y-4">
                  {statusData.map((item) => {
                    const percentage = total
                      ? Math.round((item.value / total) * 100)
                      : 0
                    return (
                      <div key={item.label}>
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="flex items-center gap-2 text-xs font-medium text-slate-600">
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{ background: item.color }}
                            />
                            {item.label}
                          </span>
                          <span className="text-xs font-bold text-slate-700">
                            {item.value}{" "}
                            <span className="font-medium text-slate-400">
                              ({percentage}%)
                            </span>
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${percentage}%`,
                              background: item.color,
                            }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-cyan-300 bg-cyan-50/55 p-5 shadow-sm">
                <div className="mb-5">
                  <h2 className="text-sm font-bold text-slate-800">
                    Reports by Category
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Issue volume across city services
                  </p>
                </div>
                <div className="space-y-3">
                  {categoryData.map((item) => (
                    <div
                      key={item.label}
                      className="grid grid-cols-[100px_1fr_24px] items-center gap-3"
                    >
                      <span className="flex items-center gap-2 text-xs font-medium text-slate-600">
                        <span style={{ color: item.color }}><CategoryIcon category={item.label} size={13} /></span>
                        {item.label}
                      </span>
                      <div className="h-7 rounded-lg bg-white/80 overflow-hidden">
                        <div
                          className="h-full rounded-lg transition-all"
                          style={{
                            width: `${(item.value / maxCategory) * 100}%`,
                            backgroundColor: `${item.color}22`,
                            borderRight: `2px solid ${item.color}`,
                          }}
                        />
                      </div>
                      <span className="text-xs font-bold text-slate-700 text-right">
                        {item.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-amber-300 bg-amber-50/60 p-5 shadow-sm">
                <div className="mb-5">
                  <h2 className="text-sm font-bold text-slate-800">
                    Priority Breakdown
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Report urgency distribution
                  </p>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {priorityData.map((item) => (
                    <div
                      key={item.label}
                      className="rounded-xl border px-2 py-3 text-center"
                      style={{ backgroundColor: `${item.color}12`, borderColor: `${item.color}35` }}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full block mx-auto mb-2"
                        style={{ background: item.color }}
                      />
                      <p className="text-xl font-bold" style={{ color: item.color }}>
                        {item.value}
                      </p>
                      <p className="text-[10px] font-semibold text-slate-500 mt-0.5">
                        {item.label}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-violet-300 bg-violet-50/60 p-5 shadow-sm">
                <div className="flex items-start justify-between gap-4 mb-5">
                  <div>
                    <h2 className="text-sm font-bold text-slate-800">
                      Human AI Oversight
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Admin decisions compared with AI suggestions
                    </p>
                  </div>
                  <AIBadge />
                </div>
                <div className="flex items-center gap-5">
                  <div className="relative w-24 h-24 shrink-0">
                    <svg width="96" height="96" viewBox="0 0 96 96">
                      <circle
                        cx="48"
                        cy="48"
                        r="38"
                        fill="none"
                        stroke="#DDD6FE"
                        strokeWidth="10"
                      />
                      <circle
                        cx="48"
                        cy="48"
                        r="38"
                        fill="none"
                        stroke="#7C3AED"
                        strokeWidth="10"
                        strokeLinecap="round"
                        strokeDasharray={`${reviewRate * 2.388} 238.8`}
                        transform="rotate(-90 48 48)"
                      />
                    </svg>
                    <div className="absolute inset-0 flex items-center justify-center">
                      <span className="text-lg font-bold text-violet-700">
                        {reviewRate}%
                      </span>
                    </div>
                  </div>
                  <div className="flex-1 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-500">
                        Admin overrides
                      </span>
                      <span className="text-sm font-bold text-emerald-600">
                        {overrides}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-500">
                        AI results reviewed
                      </span>
                      <span className="text-sm font-bold text-amber-600">
                        {aiReviewed.length}
                      </span>
                    </div>
                    <p className="pt-2 border-t border-slate-100 text-[11px] leading-relaxed text-slate-400">
                      Override rate counts reviewed AI results where the admin
                      changed category or priority.
                    </p>
                  </div>
                </div>
              </div>
            </div>
            )}
          </div>
        </div>
        <AdminMobileNav screen={screen} onNav={onNav} />
      </div>
    </div>
  )
}

// ─── Admin: Review ────────────────────────────────────────────────────────────

function ResidentNotifications({ onNav, screen, onOpenReport }: { onNav: (s: Screen) => void; screen: Screen; onOpenReport: (id: number) => void }) {
  const [items, setItems] = useState<ApiNotification[] | null>(null)
  const [error, setError] = useState("")
  useEffect(() => { api.notifications().then(result => setItems(result.items)).catch(e => setError(e instanceof Error ? e.message : "Could not load updates.")) }, [])
  return <div className="flex h-full"><ResidentSidebar screen={screen} onNav={onNav}/><div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper"><WorkspaceHeader role="resident" onNav={onNav}/><section className="min-h-0 flex-1 overflow-y-auto p-5 md:p-8"><h1 className="h-title">Notifications</h1>{error && <p role="alert" className="mt-4 text-red-700">{error}</p>}{!items && !error && <p className="mt-4 text-sm text-muted">Loading notifications…</p>}{items?.length === 0 && <p className="mt-4 rounded-xl bg-white p-5 text-sm text-muted">No notifications yet.</p>}<div className="mt-4 space-y-3">{items?.map(item => <button key={item.id} onClick={async () => { if (!item.read_at) { await api.markNotificationRead(item.id); setItems(rows => rows?.map(r => r.id === item.id ? { ...r, read_at: new Date().toISOString() } : r) ?? null) } if (item.report_id) onOpenReport(item.report_id) }} className={`block w-full rounded-xl border p-4 text-left ${item.read_at ? "border-slate-300 bg-white" : "border-blue-300 bg-blue-50"}`}><b>{item.title}</b><p className="mt-1 text-sm text-slate-600">{item.message}</p><p className="mt-2 text-xs text-muted">{formatManilaDate(item.created_at)}</p></button>)}</div></section><ResidentMobileNav active="resident-notifications" onNav={onNav}/></div></div>
}

function AdminResidents({ onNav, screen }: { onNav: (s: Screen) => void; screen: Screen }) {
  const { addressOptions, addressOptionsReady, addressOptionsError } = useContext(CivicContext)
  const [residents, setResidents] = useState<ApiResident[] | null>(null)
  const [search, setSearch] = useState("")
  const [addressFilter, setAddressFilter] = useState("all")
  const [error, setError] = useState("")
  const [showAdd, setShowAdd] = useState(false)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const load = async (q = search, address = addressFilter) => {
    try { setError(""); setResidents(await api.residents({ q, address })) }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load residents.") }
  }
  useEffect(() => { const timer = window.setTimeout(() => { void load() }, 250); return () => window.clearTimeout(timer) }, [search, addressFilter])
  const columns = "md:grid-cols-[2fr_2.5fr_2fr_5rem]"

  return (
    <div className="flex h-full min-w-0">
      <AdminSidebar screen={screen} onNav={onNav} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper">
        <WorkspaceHeader role="admin" onNav={onNav} />
        <div className="flex-1 overflow-y-auto px-4 py-5 md:px-8 md:py-8">
          <div className="mx-auto w-full max-w-6xl">
            <div className="mb-6 flex items-end justify-between gap-4">
              <div>
                <h1 className="h-title">Residents</h1>
                <p className="mt-1 text-sm text-muted">Search and manage the resident registry.</p>
              </div>
              <button onClick={() => setShowAdd(true)} disabled={!addressOptionsReady} className="min-h-11 shrink-0 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-wait disabled:opacity-60">Add Resident</button>
            </div>
            {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
            {!residents && !error && <p role="status" className="rounded-2xl border border-line bg-white p-5 text-sm font-semibold text-muted">Loading residents…</p>}
            {residents && (
              <>
                <div className="mb-4 flex flex-wrap gap-3">
                  <label className="field-label min-w-44">
                    Address
                    <select disabled={!addressOptionsReady || Boolean(addressOptionsError)} value={addressFilter} onChange={(event) => setAddressFilter(event.target.value)} className="input">
                      <option value="all">All addresses</option>
                      {addressOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                    </select>
                  </label>
                  {addressOptionsError && <p role="alert" className="self-end pb-3 text-sm text-red-700">{addressOptionsError}</p>}
                  <label className="field-label min-w-56 flex-1">
                    Search
                    <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, address, email, or phone" className="input" />
                  </label>
                </div>
                {!residents ? <p role="status" className="rounded-2xl border border-line bg-white p-5 text-sm text-muted">Loading residents…</p> : residents.length === 0 ? (
                  <div className="rounded-2xl border border-line bg-white px-5 py-12 text-center">
                    <p className="font-semibold text-ink">No residents match</p>
                    <p className="mt-1 text-sm text-muted">Try another address or search term.</p>
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-2xl border border-line bg-white">
                    <div className={`hidden gap-4 border-b border-line bg-slate-50 px-5 py-3 text-xs font-bold text-muted md:grid ${columns}`}>
                      <span>Full name</span><span>Where they live</span><span>Email</span><span className="text-right">Reports</span>
                    </div>
                    <ul className="divide-y divide-line">
                      {residents.map((resident) => (
                        <li key={resident.id} className={`grid gap-2 px-5 py-4 md:items-center md:gap-4 ${columns}`}>
                          <button onClick={() => setSelectedId(resident.id)} className="flex min-w-0 items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                            <div aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-bold text-brand">{initials(resident.name)}</div>
                            <span className="min-w-0"><span className="block truncate font-bold text-ink">{resident.name}</span><span className="block text-xs text-muted">{resident.account_status === "registered" ? "Account registered" : "No account"}</span></span>
                          </button>
                          <p className="flex min-w-0 items-start gap-2 break-words text-sm text-ink"><span className="shrink-0 text-muted"><PinIcon /></span>{resident.address || "Not provided"}</p>
                  <p className="break-all text-sm text-muted">{resident.account_status === "registered" ? resident.account_email || "" : ""}</p>
                          <div className="text-sm md:text-right"><b>{resident.reports}</b> <span className="text-muted">reports</span></div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
        <AdminMobileNav screen={screen} onNav={onNav} />
      </div>
      {showAdd && <ResidentProfileDialog mode="create" addresses={addressOptions} onClose={() => setShowAdd(false)} onSaved={async id => { setShowAdd(false); await load("", "all"); setSelectedId(id) }} />}
      {selectedId !== null && <ResidentProfileDialog mode="edit" residentId={selectedId} addresses={addressOptions} onClose={() => setSelectedId(null)} onSaved={async () => { setSelectedId(null); await load() }} />}
    </div>
  )
}

type ResidentDraft = { given_name: string; middle_name: string; last_name: string; date_of_birth: string; sex: ResidentProfileInput["sex"]; civil_status: ResidentProfileInput["civil_status"]; contact_number: string; contact_email: string; permanent_address: string }
const emptyResidentDraft: ResidentDraft = { given_name: "", middle_name: "", last_name: "", date_of_birth: "", sex: "Prefer not to say", civil_status: "Single", contact_number: "", contact_email: "", permanent_address: "" }
function toResidentDraft(resident: ApiResident): ResidentDraft { return { given_name: resident.given_name, middle_name: resident.middle_name ?? "", last_name: resident.last_name, date_of_birth: resident.date_of_birth, sex: resident.sex, civil_status: resident.civil_status, contact_number: resident.contact_number ?? "", contact_email: resident.contact_email ?? "", permanent_address: resident.address ?? "" } }
function ResidentProfileDialog({ mode, residentId, addresses, onClose, onSaved }: { mode: "create" | "edit"; residentId?: number; addresses: string[]; onClose: () => void; onSaved: (id: number) => Promise<void> }) {
  const [profile, setProfile] = useState<ApiResident | null>(null); const [draft, setDraft] = useState<ResidentDraft>(emptyResidentDraft); const [code, setCode] = useState<string | null>(null); const [codeStatus, setCodeStatus] = useState<ApiResident["code_status"] | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [editing, setEditing] = useState(mode === "create")
  const update = (key: keyof ResidentDraft, value: string) => setDraft(current => ({ ...current, [key]: value }))
  const load = async () => { if (!residentId) return; const row = await api.resident(residentId); setProfile(row); setDraft(toResidentDraft(row)); const codeResult = await api.residentCode(residentId); setCode(codeResult.code); setCodeStatus(codeResult.status) }
  const age = profile?.date_of_birth ? residentAge(profile.date_of_birth) : null
  const baseline = mode === "create" ? emptyResidentDraft : profile ? toResidentDraft(profile) : emptyResidentDraft
  const isDirty = editing && JSON.stringify(draft) !== JSON.stringify(baseline)
  const requestClose = () => { if (isDirty && !window.confirm("Discard unsaved resident changes?")) return; onClose() }
  const cancelEdit = () => { if (isDirty && !window.confirm("Discard unsaved resident changes?")) return; if (mode === "create") onClose(); else { setDraft(toResidentDraft(profile!)); setEditing(false) } }
  useEffect(() => { if (mode === "edit") void load().catch(e => setError(e instanceof Error ? e.message : "Could not load resident.")) }, [residentId])
  useEffect(() => { const close = (event: KeyboardEvent) => { if (event.key === "Escape") requestClose() }; window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close) }, [isDirty, onClose])
  useEffect(() => { if (!isDirty) return; const warnBeforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = "" }; window.addEventListener("beforeunload", warnBeforeUnload); return () => window.removeEventListener("beforeunload", warnBeforeUnload) }, [isDirty])
  const save = async (event: React.FormEvent) => { event.preventDefault(); setBusy(true); setError(""); try { const input: ResidentProfileInput = { ...draft, middle_name: draft.middle_name || null, contact_number: draft.contact_number || null, contact_email: draft.contact_email || null }; const result = mode === "create" ? await api.createResident(input) : await api.updateResident(residentId!, input); if (mode === "create") await onSaved(result.id); else { await load(); setEditing(false) } } catch (e) { setError(e instanceof Error ? e.message : "Could not save resident.") } finally { setBusy(false) } }
  const reissue = async () => { if (!profile || !window.confirm("Reissue this resident’s registration code? The current code will stop working.")) return; setError(""); try { await api.changeResidentCode(profile.id, "reissue"); await load() } catch (e) { setError(e instanceof Error ? e.message : "Could not reissue code.") } }
  const revoke = async () => { if (!profile || !window.confirm("Revoke this registration code? It can no longer be used.")) return; setError(""); try { await api.changeResidentCode(profile.id, "revoke"); await load() } catch (e) { setError(e instanceof Error ? e.message : "Could not revoke code.") } }
  const field = (label: string, key: keyof ResidentDraft, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => <label className="field-label"><span>{label}{props.required && <span className="text-red-600"> *</span>}</span><input {...props} value={draft[key] as string} onChange={event => update(key, event.target.value)} className="input" /></label>
  return <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/55 p-3 sm:p-6" onMouseDown={event => event.target === event.currentTarget && requestClose()}><section role="dialog" aria-modal="true" aria-labelledby="resident-dialog-title" className="my-auto max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-300 bg-white p-5 shadow-xl sm:p-7"><div className="flex items-start justify-between gap-4"><div><h2 id="resident-dialog-title" className="text-xl font-bold text-ink">{mode === "create" ? "Add resident" : profile?.name ?? "Resident profile"}</h2><p className="mt-1 text-sm text-muted">{mode === "create" ? "Enter the resident’s details for the registry." : "Resident profile and account information."}</p></div><button type="button" onClick={requestClose} aria-label="Close resident profile" className="grid h-10 w-10 place-items-center rounded-lg text-xl text-muted hover:bg-paper">×</button></div>
    {error && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {mode === "edit" && !profile ? <p role="status" className="mt-5 text-sm text-muted">Loading profile…</p> : editing ? <form onSubmit={save} className="mt-5 space-y-5"><fieldset><legend className="mb-3 text-sm font-bold text-ink">Personal information</legend><div className="grid gap-3 sm:grid-cols-2">{field("First name", "given_name", { required: true, maxLength: 80, autoComplete: "given-name" })}{field("Middle name", "middle_name", { maxLength: 80, autoComplete: "additional-name" })}{field("Last name", "last_name", { required: true, maxLength: 80, autoComplete: "family-name" })}{field("Date of birth", "date_of_birth", { required: true, type: "date" })}<label className="field-label">Sex<select value={draft.sex} onChange={event => update("sex", event.target.value)} className="input">{["Female", "Male", "Prefer not to say"].map(value => <option key={value}>{value}</option>)}</select></label><label className="field-label">Civil status<select value={draft.civil_status} onChange={event => update("civil_status", event.target.value)} className="input">{["Single", "Married", "Widowed", "Separated"].map(value => <option key={value}>{value}</option>)}</select></label></div></fieldset><fieldset><legend className="mb-3 text-sm font-bold text-ink">Contact information</legend><div className="grid gap-3 sm:grid-cols-2">{field("Contact number", "contact_number", { type: "tel", inputMode: "tel", maxLength: 13, pattern: "(?:\\+?63|0)9\\d{9}", title: "Enter a Philippine mobile number, such as 09171234567 or +639171234567", autoComplete: "tel" })}{field("Email address", "contact_email", { type: "email", maxLength: 190, autoComplete: "email" })}</div></fieldset><fieldset><legend className="mb-3 text-sm font-bold text-ink">Residential information</legend><label className="field-label"><span>Barangay address <span className="text-red-600">*</span></span><select required value={draft.permanent_address} onChange={event => update("permanent_address", event.target.value)} className="input"><option value="">Choose address</option>{addresses.map(address => <option key={address}>{address}</option>)}</select></label></fieldset><div className="flex justify-end gap-2 border-t border-line pt-4"><button type="button" onClick={cancelEdit} className="min-h-10 rounded-lg border border-line px-4 text-sm font-semibold text-ink">Cancel</button><button disabled={busy} className="min-h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Saving…" : "Save resident"}</button></div></form> : profile && <><div className="mt-5 grid gap-3 sm:grid-cols-2"><ResidentInfo title="Personal information" rows={[["Full name", profile.name], ["Date of birth", formatManilaDate(profile.date_of_birth, true)], ["Age", age === null ? "Not provided" : `${age} years`], ["Sex", profile.sex], ["Civil status", profile.civil_status]]}/><ResidentInfo title="Contact information" rows={[["Contact number", profile.contact_number || "Not provided"]]}/><ResidentInfo title="Residential information" rows={[["Address", profile.address || "Not provided"]]}/><ResidentInfo title="Account information" rows={[["Account", profile.account_status === "registered" ? "Registered" : "Not registered"], ["Account email", profile.account_status === "registered" ? profile.account_email || "Not available" : "Added when resident registers"], ["Reports", String(profile.reports)]]}/></div><section className="mt-4 rounded-xl border border-slate-300 bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-bold text-ink">Registration code</h3><p className="mt-1 text-xs text-muted">Status: {codeStatus ?? profile.code_status} · Expires {formatManilaDate(profile.code_expires_at, true)}</p></div>{profile.account_status === "not_registered" && (codeStatus === "available" ? <button onClick={revoke} className="min-h-9 rounded-lg border border-red-200 px-3 text-xs font-semibold text-red-700">Revoke</button> : <button onClick={reissue} className="min-h-9 rounded-lg border border-slate-400 px-3 text-xs font-semibold text-brand">Reissue code</button>)}</div>{code && <p className="mt-3 inline-flex rounded-lg bg-blue-50 px-3 py-2 font-mono text-lg font-bold tracking-[.25em] text-blue-950" aria-label="Registration code">{code}</p>}{profile.account_status === "registered" && <p className="mt-2 text-sm text-muted">This resident has already registered.</p>}</section><div className="mt-5 flex justify-end"><button onClick={() => setEditing(true)} className="min-h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white">Edit profile</button></div></>}
  </section></div>
}
function ResidentInfo({ title, rows }: { title: string; rows: [string, string][] }) { return <section className="rounded-xl border border-slate-300 bg-slate-50/70 p-4"><h3 className="text-sm font-bold text-ink">{title}</h3><dl className="mt-3 space-y-2">{rows.map(([label, value]) => <div key={label} className="grid grid-cols-[7rem_1fr] gap-2 text-sm"><dt className="text-muted">{label}</dt><dd className="break-words font-medium text-ink">{value || "Not provided"}</dd></div>)}</dl></section> }
function residentAge(dateOfBirth: string): number { const today = new Date(); const birth = new Date(`${dateOfBirth}T00:00:00`); return today.getFullYear() - birth.getFullYear() - (today.getMonth() < birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate()) ? 1 : 0) }

function PhotoOnlyModelCard({ photo }: { photo?: string }) {
  const [result, setResult] = useState<ImageModelResult | null>(null)
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading")

  useEffect(() => {
    let active = true
    if (!photo) {
      setState("failed")
      return () => {
        active = false
      }
    }
    setResult(null)
    setState("loading")
    classifyReportPhoto(photo)
      .then((prediction) => {
        if (!active) return
        setResult(prediction)
        setState("ready")
      })
      .catch(() => {
        if (active) setState("failed")
      })
    return () => {
      active = false
    }
  }, [photo])

  return (
    <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4">
      <h3 className="text-sm font-semibold text-slate-800">Trained photo classifier</h3>
      <p className="mt-1 text-xs text-slate-600">
        This model analyzes only the photo and may suggest Infrastructure or Sanitation. Separately, Gemini analyzes the report description and optional photo to suggest a category, priority, summary, and photo consistency. Staff set the status and final values.
      </p>
      {state === "loading" && (
        <p className="mt-3 text-sm text-slate-600">Analyzing the attached photo…</p>
      )}
      {state === "failed" && (
        <p className="mt-3 text-sm text-slate-600">
          No photo model result is available. Gemini triage is separate.
        </p>
      )}
      {state === "ready" && result && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="font-semibold text-slate-800">
            {result.category ?? "Uncertain — staff review needed"}
          </span>
          <span className="rounded-full bg-white px-2.5 py-1 text-xs text-slate-600">
            Classification score {Math.round(result.score * 100)}%
          </span>
        </div>
      )}
      <p className="mt-2 text-[11px] text-slate-500">
        Trained photo categories: road infrastructure and littering.
      </p>
    </div>
  )
}

function AdminReview({
  report,
  onBack,
  onUpdate,
  onTriage,
  onNav,
  screen,
}: {
  report: Report
  onBack: () => void
  onUpdate: (
    id: string,
    updates: {
      status?: Status
      category?: Category
      priority?: Priority
      comment?: string
    },
  ) => Promise<void>
  onTriage: () => Promise<void>
  onNav: (s: Screen) => void
  screen: Screen
}) {
  const [status, setStatus] = useState<Status>(report.status)
  const [category, setCategory] = useState<Category | "">(
    report.reviewed
      ? report.category
      : "",
  )
  const [priority, setPriority] = useState<Priority | "">(
    report.reviewed
      ? report.priority
      : "",
  )
  const [categoryChanged, setCategoryChanged] = useState(false)
  const [priorityChanged, setPriorityChanged] = useState(false)
  const [comment, setComment] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const statusLocked = report.status === "Resolved" || report.status === "Rejected"
  const currentStatusRank = STATUS_STEPS.indexOf(report.status)
  const statusChangeNeedsValues =
    status !== report.status && (!category || !priority)
  const initialStatusNeedsSelection =
    report.status === "Submitted" && status === "Submitted"
  const run = async (updates: {
    status?: Status
    category?: Category
    priority?: Priority
    comment?: string
  }) => {
    setBusy(true)
    setError("")
    try {
      await onUpdate(report.id, updates)
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save review.")
      return false
    } finally {
      setBusy(false)
    }
  }
  const hasChanges =
    status !== report.status ||
    (categoryChanged && Boolean(category)) ||
    (priorityChanged && Boolean(priority)) ||
    Boolean(comment.trim())
  const goBack = () => {
    if (hasChanges && !window.confirm("Leave this review without saving your changes?")) return
    onBack()
  }
  useEffect(() => {
    if (!hasChanges) return
    const warnBeforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = "" }
    window.addEventListener("beforeunload", warnBeforeUnload)
    return () => window.removeEventListener("beforeunload", warnBeforeUnload)
  }, [hasChanges])
  const saveChanges = () => {
    const updates: {
      status?: Status
      category?: Category
      priority?: Priority
      comment?: string
    } = {}
    if (status !== report.status) updates.status = status
    if (categoryChanged && category) updates.category = category
    if (priorityChanged && priority) updates.priority = priority
    if (comment.trim()) updates.comment = comment.trim()
    if (!Object.keys(updates).length) return
    if (!window.confirm("Save these review changes? The decision and resident-facing update will be recorded in the report history and cannot be removed.")) return
    void run(updates).then((saved) => {
        if (saved) {
          setComment("")
          setCategoryChanged(false)
          setPriorityChanged(false)
        }
      })
  }
  const acceptAI = () => {
    if (report.aiCategory) {
      setCategory(report.aiCategory as Category)
      setCategoryChanged(true)
    }
    if (report.aiPriority) {
      setPriority(report.aiPriority as Priority)
      setPriorityChanged(true)
    }
  }
  const triage = async () => {
    setBusy(true)
    setError("")
    try {
      await onTriage()
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI triage failed.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex h-full">
      <AdminSidebar screen={screen} onNav={onNav} navigationLocked />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-paper">
        <WorkspaceHeader role="admin" onNav={onNav} />
        <div className="flex items-center gap-3 border-b border-slate-300 bg-white px-5 py-5 md:px-8">
          <button type="button" onClick={goBack} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-slate-400 bg-white px-4 text-sm font-semibold text-slate-800 shadow-sm transition hover:border-brand hover:bg-brand-soft hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand" aria-label="Back to Reports">
            <span aria-hidden="true" className="text-lg leading-none">←</span><span className="hidden sm:inline">Back to Reports</span>
          </button>
          <div className="flex-1">
            <p className="text-xs text-slate-500">
              {report.id} · {report.resident}{report.isSynthetic ? " · SYNTHETIC DEMO DATA" : ""}
            </p>
            <h1 className="text-lg font-bold">Review Report</h1>
          </div>
          <StatusPill status={report.status} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto"><div className="mx-auto max-w-6xl space-y-6 p-5 pb-8 md:p-8">
          <section className="space-y-4">
            <h2 className="text-xs font-semibold uppercase text-slate-400">
              Resident submission
            </h2>
            {report.photo && (
              <ReportPhoto src={report.photo} alt="Report photo" />
            )}
            <div className="rounded-2xl border border-slate-300 bg-white p-4">
              <p className="text-sm text-slate-700">{report.description}</p>
              <p className="mt-3 text-xs text-slate-500">
                <PinIcon /> {report.location}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Submitted {formatManilaDate(report.submittedAt)}
              </p>
            </div>
            {report.history?.length ? (
              <div className="rounded-2xl border border-slate-300 bg-white p-4">
                <h3 className="mb-3 text-xs font-semibold uppercase text-slate-400">
                  Status history
                </h3>
                {report.history.map((item, i) => (
                  <div key={i} className="border-l-2 border-blue-200 pb-4 pl-3">
                    <p className="text-sm font-semibold">{item.to_status}</p>
                    <p className="text-xs text-slate-500">
                      {formatManilaDate(item.created_at)} · {item.actor}
                    </p>
                  </div>
                ))}
              </div>
            ) : null}
          </section>
          <div className="grid gap-5 xl:grid-cols-2">
          <section className="space-y-4">
            <h2 className="text-sm font-bold uppercase tracking-wide text-ink">AI TRIAGE</h2>
            <div className="rounded-2xl border border-indigo-300 bg-white p-4">
              <div className="flex items-center justify-between">
                <AIBadge />
                <span className="text-xs capitalize text-slate-500">
                  {report.aiStatus || "pending"}
                </span>
              </div>
              {report.aiStatus !== "done" && (
                <button
                  disabled={busy}
                  onClick={triage}
                  className="mt-3 min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold text-indigo-700 disabled:opacity-50"
                >
                  {busy
                    ? "Working…"
                    : report.aiStatus === "failed"
                      ? "Retry AI triage"
                      : report.aiStatus === "running"
                        ? "Check AI triage"
                        : "Run AI triage"}
                </button>
              )}
              {report.aiStatus === "done" && (
                <div className="mt-4 space-y-2 text-sm">
                  <p>{report.aiSummary}</p>
                  <p>
                    AI suggests: <b>{report.aiCategory || "—"}</b> ·{" "}
                    <b>{report.aiPriority || "—"}</b> · Photo consistency:{" "}
                    <b>{report.aiConsistency || "unclear"}</b>
                  </p>
                  {report.aiVisibleIssue && (
                    <p>Visible issue: {report.aiVisibleIssue}</p>
                  )}
                  {report.needsVerification && (
                    <p className="rounded-lg bg-amber-50 p-3 text-amber-800">
                      Needs human verification. {report.aiReason}
                    </p>
                  )}
                  {report.aiCategory && report.aiPriority && (
                    <button
                      disabled={busy || statusLocked || report.reviewed}
                      onClick={acceptAI}
                      className="mt-2 min-h-11 rounded-lg border border-indigo-200 px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Use AI suggestions
                    </button>
                  )}
                </div>
              )}
              {report.aiStatus === "failed" && (
                <p className="mt-3 text-sm text-amber-700">
                  AI could not complete this report. Check the error details or
                  retry.
                </p>
              )}
            </div>
            {report.photo && <PhotoOnlyModelCard photo={report.photo} />}
          </section>
          <section className="space-y-4">
            <h2 className="text-sm font-bold uppercase tracking-wide text-ink">ADMIN DECISION</h2>
            <div className="rounded-2xl border border-slate-300 bg-white p-4">
              <div className="mb-4 flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2 text-sm"><span className="text-muted">Labeled As</span><strong className="text-ink">{report.reviewed ? `${report.category} · ${report.priority}` : "Awaiting initial decision"}</strong></div>
              <p className="mb-3 text-xs font-semibold uppercase text-slate-400">
                Final Admin values
              </p>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs text-slate-500">
                  Final Admin Category
                  <select
                    value={category}
                    disabled={statusLocked || report.reviewed}
                    onChange={(e) => {
                      setCategory(e.target.value as Category | "")
                      setCategoryChanged(true)
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-400 px-3 py-2 text-sm text-slate-800 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="">Choose category</option>
                    {CATEGORIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-slate-500">
                  Final Admin Priority
                  <select
                    value={priority}
                    disabled={statusLocked || report.reviewed}
                    onChange={(e) => {
                      setPriority(e.target.value as Priority | "")
                      setPriorityChanged(true)
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-400 px-3 py-2 text-sm text-slate-800 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="">Choose priority</option>
                    {(["Low", "Medium", "High", "Urgent"] as Priority[]).map(
                      (p) => (
                        <option key={p}>{p}</option>
                      ),
                    )}
                  </select>
                </label>
              </div>
              <div className="mt-4">
                <label
                  htmlFor="report-status"
                  className="text-xs font-medium text-slate-600"
                >
                  Report status
                </label>
                <select
                  id="report-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as Status)}
                  disabled={statusLocked}
                  className="mt-1 min-h-11 w-full rounded-lg border border-slate-400 px-3 py-2 text-sm text-slate-800"
                >
                  {status === "Submitted" && (
                    <option value="Submitted" disabled>
                      Submitted (initial status)
                    </option>
                  )}
                  {STATUS_STEPS.filter(
                    (s) =>
                      s !== "Submitted" &&
                      (s === "Rejected" || STATUS_STEPS.indexOf(s) >= currentStatusRank),
                  ).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                {statusLocked && (
                  <p className="mt-2 text-xs font-medium text-slate-600">
                    This report is closed. Final admin values are locked and cannot be changed.
                  </p>
                )}
                {statusChangeNeedsValues && (
                  <p className="mt-2 text-xs font-medium text-amber-700">
                    Choose a final category and priority before changing the report status.
                  </p>
                )}
                {initialStatusNeedsSelection && (
                  <p role="status" className="mt-2 text-xs font-medium text-amber-700">
                    Choose the next report status before saving the initial review.
                  </p>
                )}
              </div>
              <label htmlFor="review-comment" className="mt-4 block text-xs font-medium text-slate-600">
                Comment for resident (optional)
              </label>
              <textarea
                id="review-comment"
                value={comment}
                disabled={statusLocked}
                onChange={(e) => setComment(e.target.value)}
                maxLength={2000}
                rows={3}
                placeholder="Share an update with the resident…"
                className="mt-1 w-full rounded-xl border border-slate-400 px-3 py-2 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-200 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
              />
              <button
                disabled={busy || statusLocked || !hasChanges || statusChangeNeedsValues || initialStatusNeedsSelection}
                onClick={saveChanges}
                className="mt-4 min-h-11 w-full rounded-xl bg-[#2357C3] py-3 text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy
                  ? "Saving…"
                  : status === "Resolved" || status === "Rejected"
                    ? "Save Final Review"
                    : "Save Review"}
              </button>
            </div>
            <div className="rounded-2xl border border-slate-300 bg-white p-4">
              <p className="mb-3 text-xs font-semibold uppercase text-slate-400">
                Comments Visible to Resident
              </p>
              {report.adminComments?.map((item) => (
                <div key={item.id} className="mb-2 rounded-xl bg-slate-50 p-3">
                  <p className="text-xs font-semibold">
                    {item.author} · {formatManilaDate(item.createdAt)}
                  </p>
                  <p className="mt-1 text-sm text-slate-600">{item.text}</p>
                </div>
              ))}
            </div>
            {error && (
              <p role="alert" className="text-sm text-red-700">
                {error}
              </p>
            )}
          </section>
          </div>
        </div></div>
        <AdminMobileNav screen={screen} onNav={onNav} navigationLocked />
      </div>
    </div>
  )
}
function toReport(data: ApiReport, user: User): Report {
  return {
    id: data.code,
    reportId: data.id,
    description: data.description,
    location: data.location_text,
    category: (data.category || "Other") as Category,

    priority: (data.priority || "Medium") as Priority,
    status: data.status,
    submittedAt: data.created_at,
    updatedAt: data.updated_at,
    photo: data.photo_id ? api.photoUrl(data.photo_id) : undefined,
    photoHint: data.add_photo_hint,
    aiSummary: data.ai_summary || "No AI triage has been run yet.",
    reviewed: Boolean(data.category && data.priority),

    aiConfirmed: Boolean(
      data.ai_status === "done" &&
        data.category &&
        data.priority &&
        data.category === data.ai_category &&
        data.priority === data.ai_priority,
    ),
    resident: data.resident || user.name,
    aiStatus: data.ai_status,
    aiConsistency: data.ai_consistency,
    aiConfidence: data.ai_confidence,
    aiReason: data.ai_reason,
    needsVerification: Boolean(data.needs_verification),
    isSynthetic: Boolean(data.is_synthetic),

    aiCategory: data.ai_category,

    aiPriority: data.ai_priority,

    aiVisibleIssue: data.ai_visible_issue,
    adminComments:
      data.comments?.map((item) => ({
        id: String(item.id),
        author: item.author,
        text: item.body,
        createdAt: item.created_at,
      })) ?? [],

    history: data.history ?? [],
  } as Report
}

function PasswordChangeForm({ onComplete, onDirtyChange, compact = false }: { onComplete?: () => void; onDirtyChange?: (dirty: boolean) => void; compact?: boolean }) {
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const [showCurrent, setShowCurrent] = useState(false)
  const [showNext, setShowNext] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")
  const [busy, setBusy] = useState(false)
  const checks = passwordRuleChecks(next)
  const strong = checks.every(Boolean)
  const hasDraft = Boolean(current || next || confirm)
  useEffect(() => { onDirtyChange?.(hasDraft) }, [hasDraft, onDirtyChange])
  useEffect(() => {
    if (!hasDraft) return
    const warnBeforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = "" }
    window.addEventListener("beforeunload", warnBeforeUnload)
    return () => window.removeEventListener("beforeunload", warnBeforeUnload)
  }, [hasDraft])
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError("")
    setSuccess("")
    if (!strong || next !== confirm) {
      setError(next !== confirm ? "Passwords do not match." : "Use at least 10 characters with upper and lowercase letters, a number, and a symbol.")
      return
    }
    if (!window.confirm("Change your password? Your current password will stop working after this change.")) return
    setBusy(true)
    try {
      await api.changePassword(current, next)
      setCurrent("")
      setNext("")
      setConfirm("")
      setSuccess("Password updated successfully.")
      onComplete?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not change password.")
    } finally {
      setBusy(false)
    }
  }
  return <form className={`space-y-4 ${compact ? "" : "w-full max-w-md rounded-2xl border border-slate-300 bg-white p-6"}`} onSubmit={submit}>
    <div><h2 className="text-xl font-bold">Change your password</h2>{!compact && <p className="mt-1 text-sm text-muted">Set a new password to continue.</p>}</div>
    <PasswordField label="Current password" visible={showCurrent} onToggle={() => setShowCurrent(value => !value)} autoComplete="current-password" value={current} onChange={setCurrent} />
    <PasswordField label="New password" visible={showNext} onToggle={() => setShowNext(value => !value)} autoComplete="new-password" value={next} onChange={setNext} minLength={10} />
    <div className="rounded-xl border border-slate-300 bg-paper p-3" aria-live="polite"><div className="mb-2 flex gap-1" aria-label={`Password strength: ${strong ? "strong" : checks.filter(Boolean).length >= 3 ? "medium" : "weak"}`}>{checks.map((passed, index) => <span key={index} className={`h-1.5 flex-1 rounded-full ${passed ? "bg-emerald-500" : "bg-slate-200"}`} />)}</div><p className="text-xs text-muted">{strong ? "Strong password" : "Use at least 10 characters with uppercase, lowercase, a number, and a symbol."}</p></div>
    <PasswordField label="Confirm new password" visible={showConfirm} onToggle={() => setShowConfirm(value => !value)} autoComplete="new-password" value={confirm} onChange={setConfirm} />
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {success && <p role="status" className="text-sm text-emerald-700">{success}</p>}
    <button disabled={busy || !current || !strong || next !== confirm} className="min-h-11 rounded-xl bg-brand px-5 font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Save new password"}</button>
  </form>
}

function PasswordField({ label, visible, onToggle, value, onChange, autoComplete, minLength }: { label: string; visible: boolean; onToggle: () => void; value: string; onChange: (value: string) => void; autoComplete: string; minLength?: number }) {
  return <label className="field-label">{label}<span className="relative mt-1 block"><input required minLength={minLength} type={visible ? "text" : "password"} autoComplete={autoComplete} value={value} onChange={event => onChange(event.target.value)} className="input pr-12" /><button type="button" onClick={onToggle} aria-label={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`} aria-pressed={visible} className="absolute inset-y-0 right-2 grid w-10 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{visible ? <><path d="M3 3l18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c5 0 8.5 4.4 9 7-.2 1-1.2 2.5-2.5 3.7M6.2 6.2C3.8 7.7 2.3 10 2 12c.5 2.6 4 7 10 7 1 0 1.9-.1 2.7-.4"/></> : <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></>}</svg></button></span></label>
}

function PasswordChangeScreen({ onComplete }: { onComplete: () => void }) {
  return <main className="grid h-full place-items-center bg-paper p-5"><PasswordChangeForm onComplete={onComplete} /></main>
}

export default function App() {
  const [screen, setScreen] = useState<Screen>(
    () => readRoute().screen ?? "onboarding",
  )
  const [reports, setReports] = useState<Report[]>([])
  const [selectedReport, setSelectedReport] = useState<Report | null>(null)
  const [currentUser, setCurrentUser] = useState<User | null>(null)
  const [addressOptions, setAddressOptions] = useState<string[]>([])
  const [addressOptionsReady, setAddressOptionsReady] = useState(false)
  const [addressOptionsError, setAddressOptionsError] = useState("")
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)
  const [notificationCount, setNotificationCount] = useState(0)
  const autoTriageTimes = useRef(new Map<number, number>())

  useEffect(() => {
    if (!currentUser) return
    const expireSession = () => {
      setCurrentUser(null)
      setReports([])
      setSelectedReport(null)
      setScreen("onboarding")
      window.history.replaceState(null, "", window.location.pathname)
      setError("Your session expired. Please sign in again.")
    }
    window.addEventListener("civicai:session-expired", expireSession)
    return () =>
      window.removeEventListener("civicai:session-expired", expireSession)
  }, [currentUser?.id])

  useEffect(() => {
    let active = true
    if (!currentUser || currentUser.must_change_password) {
      setAddressOptions([])
      setAddressOptionsReady(false)
      setAddressOptionsError("")
      return () => { active = false }
    }
    setAddressOptionsReady(false)
    setAddressOptionsError("")
    api.addresses()
      .then((options) => active && setAddressOptions(options))
      .catch((e) => {
        if (!active) return
        const message = e instanceof Error ? e.message : "Could not load official addresses."
        setAddressOptionsError(message)
        setError(message)
      })
      .finally(() => active && setAddressOptionsReady(true))
    return () => { active = false }
  }, [currentUser?.id])

  const refreshReports = async (user: User) => {
    const rows = await api.reports()
    const next = rows.map((row) => toReport(row, user))
    setReports(next)
    const route = readRoute()
    setSelectedReport((old) =>
      old
        ? (next.find((item) => item.reportId === old.reportId) ?? old)
        : route.reportId
          ? (next.find((item) => item.reportId === route.reportId) ?? null)
          : null,
    )
    if (
      route.reportId &&
      !next.some((item) => item.reportId === route.reportId)
    )
      setScreen(user.role === "admin" ? "admin-dashboard" : "resident-home")
    return next
  }

  useEffect(() => {
    let active = true
    api
      .me()
      .then(async (user) => {
        if (!active) return
        setCurrentUser(user)
        if (user.must_change_password) { setScreen("password-change"); return }
        const route = readRoute()
        const validForRole =
          route.screen &&
          (user.role === "admin"
            ? route.screen.startsWith("admin-")
            : route.screen.startsWith("resident-"))
        setScreen(
          validForRole
            ? route.screen!
            : user.role === "admin"
              ? "admin-dashboard"
              : "resident-home",
        )
        try {
          await refreshReports(user)
        } catch (e) {
          if (active)
            setError(e instanceof Error ? e.message : "Could not load reports.")
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!currentUser || currentUser.role !== "resident" || currentUser.must_change_password) { setNotificationCount(0); return }
    let active = true
    const refresh = () => { if (document.visibilityState === "visible") api.notifications().then(data => active && setNotificationCount(data.unread_count)).catch(() => {}) }
    refresh()
    const timer = window.setInterval(refresh, 20000)
    return () => { active = false; window.clearInterval(timer) }
  }, [currentUser?.id, currentUser?.role, currentUser?.must_change_password])

  useEffect(() => {
    if (!currentUser || loading || screen === "onboarding") return
    const url = new URL(window.location.href)
    url.searchParams.set("screen", screen)
    if (
      ["admin-review", "resident-detail", "resident-ai"].includes(screen) &&
      selectedReport
    )
      url.searchParams.set("report", String(selectedReport.reportId))
    else url.searchParams.delete("report")
    window.history.replaceState(null, "", url)
  }, [currentUser?.id, loading, screen, selectedReport?.reportId])

  useEffect(() => {
    if (!currentUser || currentUser.role !== "admin" || currentUser.must_change_password) return
    const now = Date.now()
    reports.forEach((report) => {
      if (report.aiStatus !== "pending" && report.aiStatus !== "running") return
      const lastAttempt = autoTriageTimes.current.get(report.reportId) ?? 0
      if (now - lastAttempt < 60_000) return
      autoTriageTimes.current.set(report.reportId, now)
      void api
        .runTriage(report.reportId)
        .then(() => refreshReports(currentUser))
        .catch(() => {})
    })
  }, [currentUser?.id, currentUser?.role, reports])

  useEffect(() => {
    if (!currentUser || currentUser.must_change_password) return
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return
      api
        .reports()
        .then((rows) => {
          const next = rows.map((row) => toReport(row, currentUser))
          setReports(next)
          setSelectedReport((old) =>
            old
              ? (next.find((item) => item.reportId === old.reportId) ?? old)
              : null,
          )
        })
        .catch(() => {})
    }, 8000)
    return () => window.clearInterval(timer)
  }, [currentUser?.id, currentUser?.role])

  const handleAuth = async (user: User) => {
    setCurrentUser(user)
    setError("")
    if (user.must_change_password) { setScreen("password-change"); return }
    setScreen(user.role === "admin" ? "admin-dashboard" : "resident-home")
    await refreshReports(user)
  }
  const handleNav = async (next: Screen) => {
    if ((screen === "resident-detail" || screen === "admin-review") && next !== "onboarding") return
    if (next === "onboarding") {
      if (!window.confirm("Sign out of CivicAI?")) return
      try {
        await api.logout()
      } catch {
        /* Return to login even if the session already expired. */
      }
      setCurrentUser(null)
      setReports([])
      setSelectedReport(null)
      window.history.replaceState(null, "", window.location.pathname)
    }
    setScreen(next)
  }
  const handleUpdateReport = async (
    id: string,
    updates: {
      status?: Status
      category?: Category
      priority?: Priority
      comment?: string
    },
  ) => {
    const report = reports.find((item) => item.id === id)
    if (!report) return
    await api.updateReport({ id: report.reportId, ...updates })
    if (currentUser) await refreshReports(currentUser)
  }
  const handleTriage = async (reportId: number) => {
    try {
      await api.runTriage(reportId)
      if (currentUser) await refreshReports(currentUser)
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI triage failed.")
    }
  }

  const handleRetryPhoto = async (reportId: number, photo: File) => {
    await api.uploadPhoto(reportId, photo)
    const result = await api.runTriage(reportId)
    if (currentUser) await refreshReports(currentUser)
    if (result.ai_status === "failed")
      throw new Error(
        "Photo uploaded, but AI could not review the report. Staff can review it manually.",
      )
  }
  const handleCreateReport = async (
    description: string,
    location: string,
    photo: File | null,
  ) => {
    const created = await api.createReport(description, location)
    if (photo) {
      try {
        await api.uploadPhoto(created.id, photo)
      } catch (e) {
        setError(
          `Report ${created.code} was submitted, but the photo did not upload: ${
            e instanceof Error ? e.message : "upload failed"
          }`,
        )
      }
    }

    void api
      .runTriage(created.id)
      .then((result) => {
        if (result.ai_status === "failed")
          setError(
            "Report saved, but automatic AI suggestions could not be generated. Staff can review it manually.",
          )
      })
      .catch(() =>
        setError(
          "Report saved, but automatic AI suggestions could not be generated. Staff can review it manually.",
        ),
      )
    if (!currentUser) return

    const refreshed = await refreshReports(currentUser)

    setSelectedReport(
      refreshed.find((item) => item.reportId === created.id) ?? {
        id: created.code,
        reportId: created.id,
        description,
        location,
        status: "Submitted",
        category: "Other",
        priority: "Medium",
        submittedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        aiSummary:
          "AI suggestions are generated automatically for staff review.",
        aiConfirmed: false,
        resident: currentUser.name,
      },
    )
    setScreen("resident-ai")
  }

  const openResidentReport = (id: number) => {
    const found = reports.find(report => report.reportId === id)
    if (!found) return
    setSelectedReport(found)
    setScreen("resident-detail")
  }

  const renderScreen = () => {
    if (loading)
      return (
        <div className="min-h-screen grid place-items-center text-slate-600">
          Loading CivicAI…
        </div>
      )
    if (!currentUser) return <Onboarding onSelect={handleAuth} />
    if (screen === "password-change" || currentUser.must_change_password) return <PasswordChangeScreen onComplete={async () => { const updated = { ...currentUser, must_change_password: false }; setCurrentUser(updated); setScreen(updated.role === "admin" ? "admin-dashboard" : "resident-home"); try { await refreshReports(updated) } catch {} }} />
    switch (screen) {
      case "resident-home":
        return (
          <ResidentHome
            reports={reports}
            onSelect={(r) => {
              setSelectedReport(r)
              setScreen("resident-detail")
            }}
            onNav={handleNav}
            screen={screen}
          />
        )
      case "resident-new":
        return (
          <ResidentNew
            onNav={handleNav}
            onSubmit={handleCreateReport}
            screen={screen}
            initialLocation={currentUser.permanent_address}
          />
        )
      case "resident-ai":
        return selectedReport ? (
          <ResidentAI
            report={selectedReport}
            onNav={handleNav}
            onRetryPhoto={handleRetryPhoto}
            screen={screen}
          />
        ) : null
      case "resident-detail":
        return selectedReport ? (
          <ResidentDetail
            report={selectedReport}
            onBack={() => setScreen("resident-home")}
            onNav={handleNav}
            onRetryPhoto={handleRetryPhoto}
            screen={screen}
          />
        ) : null
      case "resident-profile":
        return (
          <ResidentProfile
            reports={reports}
            onNav={handleNav}
            screen={screen}
            user={currentUser}
          />
        )
      case "resident-notifications":
        return <ResidentNotifications onNav={handleNav} screen={screen} onOpenReport={openResidentReport} />
      case "admin-dashboard":
        return (
          <AdminDashboard
            reports={reports}
            onSelect={(r) => {
              setSelectedReport(r)
              setScreen("admin-review")
            }}
            onNav={handleNav}
            screen={screen}
          />
        )
      case "admin-statistics":
        return (
          <AdminStatistics
            reports={reports}
            onNav={handleNav}
            screen={screen}
          />
        )
      case "admin-residents":
        return <AdminResidents onNav={handleNav} screen={screen} />
      case "admin-review":
        return selectedReport ? (
          <AdminReview
            key={selectedReport.reportId}
            report={selectedReport}
            onBack={() => setScreen("admin-dashboard")}
            onUpdate={handleUpdateReport}
            onTriage={() => handleTriage(selectedReport.reportId)}
            onNav={handleNav}
            screen={screen}
          />
        ) : null
      default:
        return null
    }
  }

  return (
    <CivicContext.Provider value={{ user: currentUser, reports, addressOptions, addressOptionsReady, addressOptionsError, notificationCount, syncNotificationCount: setNotificationCount, openResidentReport }}>
      <div className="fixed inset-0 flex flex-col overflow-hidden">
        {error && (
          <div
            role="alert"
            aria-live="polite"
            className="z-50 flex shrink-0 items-start justify-between gap-3 border-b border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 shadow-sm"
          >
            {error}
            <button onClick={() => setError("")} className="shrink-0 font-bold">
              Dismiss
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1">{renderScreen()}</div>
      </div>
    </CivicContext.Provider>
  )
}
