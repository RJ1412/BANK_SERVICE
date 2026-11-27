export const API_BASE = (
  process.env.REACT_APP_API_URL ||
  process.env.REACT_APP_RELAY_URL ||
  ""
).replace(/\/+$/, "");

export function apiUrl(path) {
  return `${API_BASE}${path}`;
}
