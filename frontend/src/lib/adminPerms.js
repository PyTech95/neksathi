// Admin rights. A Super Admin can open everything; a staff admin only the
// sections in `admin_perms`. The server enforces the same rules on every admin
// API, so this file only decides what to SHOW.
// `is_super_admin` is missing on an older server: treat that admin as Super Admin.
export const isSuper = (u) => !!u?.is_admin && u.is_super_admin !== false;

// perm: a right key ("qr"), a list (any of them), "super", or undefined (every admin).
export function can(u, perm) {
  if (!u?.is_admin) return false;
  if (isSuper(u)) return true;
  if (!perm) return true;
  if (perm === "super") return false;
  const have = u.admin_perms || [];
  return (Array.isArray(perm) ? perm : [perm]).some((p) => have.includes(p));
}
