import type { SupabaseClient } from "@supabase/supabase-js";
import { AVATAR_PRESETS, ownAvatarPath, PROFILE_AVATAR_BUCKET } from "../profile-avatar.ts";

export async function resolveProfileAvatar(
  admin: Pick<SupabaseClient, "storage">, userId: string, avatarPath: unknown, avatarPreset: unknown,
) {
  const preset = (AVATAR_PRESETS.find((item) => item.id === avatarPreset) ?? AVATAR_PRESETS[0]).image;
  const path = ownAvatarPath(userId, avatarPath);
  if (!path) return preset;
  try {
    const { data } = await admin.storage.from(PROFILE_AVATAR_BUCKET).createSignedUrl(path, 3600);
    return data?.signedUrl ?? preset;
  } catch {
    return preset;
  }
}

// Call after authorizing the containing workspace data. Auth metadata and
// private Storage paths stay on the server; callers receive display URLs only.
export async function resolveMemberAvatars(admin: Pick<SupabaseClient, "auth" | "storage">, userIds: readonly string[]): Promise<Map<string, string>> {
  const avatars = new Map<string, string>();
  const ids = [...new Set(userIds.filter(Boolean))];
  for (let offset = 0; offset < ids.length; offset += 8) {
    await Promise.allSettled(ids.slice(offset, offset + 8).map(async (id) => {
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (error || !data.user) return;
      const metadata = data.user.user_metadata ?? {};
      avatars.set(id, await resolveProfileAvatar(admin, id, metadata.avatar_path, metadata.avatar_preset));
    }));
  }
  return avatars;
}
