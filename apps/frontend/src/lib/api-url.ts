// The generated client includes /api in each path.
export const apiBaseUrl =
  import.meta.env.VITE_API_URL?.trim()
    .replace(/\/+$/, "")
    .replace(/\/api$/i, "") || "";
export function apiUrl(path: string) {
  return new URL(apiBaseUrl + "/api/" + path, window.location.origin).href;
}
