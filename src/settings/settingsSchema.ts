/**
 * Settings tree: one root cover → the group rail ("子集") → the group's option
 * tiles. Flat by design: the former four tabs are gone, so a group is the only
 * thing the shell tracks. Adding a group or an option here is the only edit
 * needed for it to appear, be searchable and be breadcrumbed.
 *
 * The tree is grouped around what a person touches, not around the modules that
 * implement it: 个人资料 (nickname, avatar, sync), 风格 (theme + colour +
 * language in one rail), 来源 (WebDAV / local folders), 存储 (downloads, cache
 * and the stream buffer) and 关于.
 */
import type { Component } from "vue";
import { HardDrive, Info, Moon, Server, Sun, User } from "@lucide/vue";

export type GroupId = "profile" | "style" | "sources" | "storage" | "about";

export interface SettingGroup {
  id: GroupId;
  titleKey: string;
  icon: Component;
}

/** Level two, in display order. Every group owns one square cover here. */
export const SETTINGS_GROUPS: SettingGroup[] = [
  { id: "profile", titleKey: "settings.groups.profile", icon: User },
  { id: "style", titleKey: "settings.groups.style", icon: Sun },
  { id: "sources", titleKey: "settings.groups.sources", icon: Server },
  { id: "storage", titleKey: "settings.groups.storage", icon: HardDrive },
  { id: "about", titleKey: "settings.groups.about", icon: Info },
];

/** Theme covers preview their own face instead of an icon. */
export const THEME_FACES = { light: Sun, dark: Moon };

/** One searchable option tile; `id` is also the `data-setting` hook the shell scrolls to. */
export interface SettingEntry {
  id: string;
  group: GroupId;
  labelKey: string;
  /** Extra words a user may type instead of the label (both languages). */
  keywords: string[];
}

export const SETTINGS_INDEX: SettingEntry[] = [
  { id: "profile.nickname", group: "profile", labelKey: "settings.profile.nickname", keywords: ["昵称", "名字", "nickname", "name"] },
  { id: "profile.avatar", group: "profile", labelKey: "settings.profile.avatar", keywords: ["头像", "照片", "avatar", "picture"] },
  { id: "profile.sync", group: "profile", labelKey: "settings.profile.sync", keywords: ["同步", "刷新", "webdav", "sync", "refresh"] },
  { id: "appearance.theme", group: "style", labelKey: "settings.groups.theme", keywords: ["风格", "主题", "亮", "暗", "深色", "theme", "dark", "light", "style"] },
  { id: "appearance.accent", group: "style", labelKey: "settings.groups.color", keywords: ["强调色", "主题色", "颜色", "accent", "color"] },
  { id: "appearance.language", group: "style", labelKey: "settings.groups.language", keywords: ["语言", "中文", "英文", "language", "locale"] },
  { id: "sources.webdav", group: "sources", labelKey: "settings.sources.webdav", keywords: ["webdav", "云端", "远程", "server"] },
  { id: "sources.local", group: "sources", labelKey: "settings.sources.local", keywords: ["本地", "文件夹", "手机", "local", "folder"] },
  { id: "downloads.downloading", group: "storage", labelKey: "settings.downloads.downloading", keywords: ["正在下载", "进度", "downloading"] },
  { id: "downloads.downloaded", group: "storage", labelKey: "settings.downloads.downloaded", keywords: ["已下载", "downloaded"] },
  { id: "cache.concurrent", group: "storage", labelKey: "settings.cache.concurrent", keywords: ["并发", "同时下载", "concurrent"] },
  { id: "cache.dir", group: "storage", labelKey: "settings.cache.dir", keywords: ["缓存目录", "路径", "文件夹", "cache", "folder", "path"] },
  { id: "cache.pinned", group: "storage", labelKey: "settings.cache.pinned", keywords: ["手动缓存", "pinned"] },
  { id: "cache.clear", group: "storage", labelKey: "settings.cache.clear", keywords: ["清除", "清空", "清理", "clear", "clean"] },
  { id: "cache.stream", group: "storage", labelKey: "settings.cache.streamEnabled", keywords: ["流式", "缓冲", "stream", "buffer"] },
  { id: "cache.usage", group: "storage", labelKey: "settings.cache.usage", keywords: ["占用", "用量", "usage"] },
  { id: "cache.prefetch", group: "storage", labelKey: "settings.cache.prefetch", keywords: ["预读", "秒数", "prefetch"] },
  { id: "about.version", group: "about", labelKey: "settings.about.version", keywords: ["版本", "version", "版本号"] },
  { id: "about.author", group: "about", labelKey: "settings.about.author", keywords: ["作者", "author"] },
];

export function findGroup(id: GroupId): SettingGroup | undefined {
  return SETTINGS_GROUPS.find((group) => group.id === id);
}

/** How many option tiles a group shows, printed under its level-two cover. */
export const GROUP_OPTIONS: Record<GroupId, number> = {
  // 昵称 / 头像 / 同步
  profile: 3,
  // 主题 2 + 颜色 6 + 语言 2, merged into one rail
  style: 10,
  // WebDAV / 本地
  sources: 2,
  // 下载中 / 已下载 / 同时下载 / 缓存目录 / 手动缓存 / 清除缓存 / 流式缓冲 / 占用 / 预读
  storage: 9,
  about: 2,
};
