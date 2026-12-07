export type User = {
  id: number
  name: string
  email: string
  role: "resident" | "admin"
  permanent_address?: string | null
  csrf_token?: string
  must_change_password?: boolean | number
}
export type ApiResident = {
  id: number
  name: string
  given_name: string
  middle_name: string | null
  last_name: string
  date_of_birth: string
  sex: "Female" | "Male" | "Prefer not to say"
  civil_status: "Single" | "Married" | "Widowed" | "Separated"
  contact_number: string | null
  contact_email: string | null
  purok: string
  account_email: string | null
  address: string | null
  reports: number
  account_status: "registered" | "not_registered"
  code_status: "available" | "used" | "expired" | "revoked"
  code_expires_at: string
}
export type ResidentProfileInput = Pick<ApiResident, "given_name" | "middle_name" | "last_name" | "date_of_birth" | "sex" | "civil_status" | "contact_number" | "contact_email" | "purok"> & { permanent_address: string }
export type ApiNotification = {
  id: number
  report_id: number | null
  title: string
  message: string
  created_at: string
  read_at: string | null
}
export type ApiReport = {
  id: number
  code: string
  description: string
  location_text: string
  status: "Submitted" | "In Review" | "In Progress" | "Resolved" | "Rejected"
  category: string | null
  priority: string | null
  ai_summary: string | null
  photo_id: number | null
  add_photo_hint?: string | null
  created_at: string
  updated_at: string
  resident?: string
  ai_status?: "pending" | "running" | "done" | "failed"
  is_synthetic?: number
  ai_category?: string | null
  ai_priority?: string | null
  ai_visible_issue?: string | null
  ai_consistency?: "match" | "partial" | "mismatch" | "unclear" | null
  ai_confidence?: number | null
  ai_reason?: string | null
  needs_verification?: number
  comments?: { id: number; author: string; body: string; created_at: string }[]
  history?: {
    from_status: string | null
    to_status: string
    created_at: string
    actor: string
  }[]
}

let csrfToken = ""

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (!(init.body instanceof FormData) && init.body !== undefined)
    headers.set("Content-Type", "application/json")
  const method = (init.method ?? "GET").toUpperCase()
  if (method !== "GET" && csrfToken) headers.set("X-CSRF-Token", csrfToken)
  const response = await fetch(`/api/${path}`, {
    ...init,
    headers,
    credentials: "same-origin",
  })
  const contentType = response.headers.get("content-type") ?? ""
  const body = contentType.includes("application/json")
    ? await response.json()
    : await response.text()
  if (!response.ok) {
    if (response.status === 401) {
      csrfToken = ""
      if (path !== "login.php" && path !== "register.php" && path !== "me.php")
        window.dispatchEvent(new Event("civicai:session-expired"))
    }
    const message =
      typeof body === "object" && body && "error" in body
        ? String(body.error)
        : `Request failed (${response.status})`
    throw new Error(message)
  }
  if (body && typeof body === "object" && "csrf_token" in body) {
    const token = (body as { csrf_token?: unknown }).csrf_token
    if (typeof token === "string") csrfToken = token
  }
  return body as T
}

export const api = {
  me: () => request<User>("me.php"),
  login: (email: string, password: string) =>
    request<User>("login.php", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  register: (
    name: string,
    email: string,
    password: string,
    adultConfirm: boolean,
    registrationCode: string,
  ) =>
    request<{ ok: boolean }>("register.php", {
      method: "POST",
      body: JSON.stringify({
        name,
        email,
        password,
        adult_confirm: adultConfirm,
        registration_code: registrationCode,
      }),
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<User>("change_password.php", {
      method: "POST",
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    }),
  logout: async () => {
    const result = await request<{ ok: boolean }>("logout.php", {
      method: "POST",
      body: "{}",
    })
    csrfToken = ""
    return result
  },
  addresses: () => request<string[]>("addresses.php"),
  reports: () => request<ApiReport[]>("reports.php"),
  residents: (filters: { q?: string; address?: string } = {}) => {
    const params = new URLSearchParams()
    if (filters.q) params.set("q", filters.q)
    if (filters.address && filters.address !== "all") params.set("address", filters.address)
    return request<ApiResident[]>(`residents.php${params.size ? `?${params}` : ""}`)
  },
  resident: (id: number) => request<ApiResident>(`resident_detail.php?id=${id}`),
  createResident: (profile: ResidentProfileInput) =>
    request<{ id: number }>("residents.php", {
      method: "POST",
      body: JSON.stringify(profile),
    }),
  updateResident: (id: number, profile: ResidentProfileInput) =>
    request<ApiResident>("resident_detail.php", { method: "POST", body: JSON.stringify({ id, ...profile }) }),
  residentCode: (residentId: number) =>
    request<{ code: string | null; status: ApiResident["code_status"]; expires_at: string }>(`resident_code.php?resident_id=${residentId}`),
  changeResidentCode: (residentId: number, action: "reissue" | "revoke") =>
    request<{ ok?: boolean; expires_in_days?: number }>("resident_code.php", {
      method: "POST",
      body: JSON.stringify({ resident_id: residentId, action }),
    }),
  notifications: () => request<{ items: ApiNotification[]; unread_count: number }>("notifications.php"),
  markNotificationRead: (id: number) =>
    request<{ ok: boolean }>("notification_read.php", { method: "POST", body: JSON.stringify({ id }) }),
  createReport: (
    description: string,
    location: string,
  ) =>
    request<{ id: number; code: string }>("reports.php", {
      method: "POST",
      body: JSON.stringify({
        description,
        location,
      }),
    }),
  uploadPhoto: (reportId: number, photo: File) => {
    const form = new FormData()
    form.set("report_id", String(reportId))
    form.set("photo", photo)
    return request<{ id: number }>("photo.php", { method: "POST", body: form })
  },
  updateReport: (payload: {
    id: number
    status?: string
    category?: string
    priority?: string
    comment?: string
  }) =>
    request<{ ok: boolean }>("report_review.php", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  runTriage: (reportId: number) =>
    request<Record<string, unknown>>("triage.php", {
      method: "POST",
      body: JSON.stringify({ report_id: reportId }),
    }),

  addComment: (reportId: number, body: string) =>
    request<{ id: number }>("comments.php", {
      method: "POST",
      body: JSON.stringify({ report_id: reportId, body }),
    }),
  photoUrl: (photoId: number) =>
    `/api/photo.php?id=${encodeURIComponent(photoId)}`,
}
