/**
 * Settings tree: three levels, each a rail of covers, the same shape the home
 * page draws.
 *
 *   1. group   常规 / 来源 / 存储                    large covers
 *   2. subset  昵称 / 头像 / 同步 / 主题 / 颜色 …      small covers
 *   3. option  浅色 / 缓存目录 …                       small covers, the setting
 *
 * The three profile entries sit one level higher than the rest: 昵称 / 头像 /
 * 同步 are sides of the same thing (who you are and where it syncs), so they are
 * peers of 主题 instead of a 个人资料 folder that would hold exactly one row.
 *
 * A group owns its subsets in display order, a subset owns the option tiles the
 * shell draws and the search index points at. Adding a subset or an option here
 * is the only edit needed for it to appear, be searchable and be breadcrumbed.
 */
import type { Component } from "vue";
import { Download, Gauge, HardDrive, ImagePlus, Info, Languages, Moon, Palette, RefreshCw, Server, Sun, User } from "@lucide/vue";

export type GroupId = "general" | "sources" | "storage";

export type SubsetId =
  | "nickname"
  | "avatar"
  | "sync"
  | "theme"
  | "color"
  | "language"
  | "about"
  | "webdav"
  | "local"
  | "downloads"
  | "cache"
  | "buffer";

/** Level one: the page's own categories. */
export interface SettingGroup {
  id: GroupId;
  titleKey: string;
  icon: Component;
  /** Level two, in display order. */
  subsets: SubsetId[];
}

export interface SettingSubset {
  id: SubsetId;
  group: GroupId;
  titleKey: string;
  icon: Component;
}

export const SETTINGS_GROUPS: SettingGroup[] = [
  // 昵称 / 头像 / 同步 / 主题 / 颜色 / 语言 / 关于
  { id: "general", titleKey: "settings.groups.general", icon: User, subsets: ["nickname", "avatar", "sync", "theme", "color", "language", "about"] },
  // WebDAV / 本地
  { id: "sources", titleKey: "settings.groups.sources", icon: Server, subsets: ["webdav", "local"] },
  // 下载 / 缓存 / 缓冲
  { id: "storage", titleKey: "settings.groups.storage", icon: HardDrive, subsets: ["downloads", "cache", "buffer"] },
];

export const SETTINGS_SUBSETS: SettingSubset[] = [
  { id: "nickname", group: "general", titleKey: "settings.profile.nickname", icon: User },
  { id: "avatar", group: "general", titleKey: "settings.profile.avatar", icon: ImagePlus },
  { id: "sync", group: "general", titleKey: "settings.profile.sync", icon: RefreshCw },
  { id: "theme", group: "general", titleKey: "settings.groups.theme", icon: Sun },
  { id: "color", group: "general", titleKey: "settings.groups.color", icon: Palette },
  { id: "language", group: "general", titleKey: "settings.groups.language", icon: Languages },
  { id: "about", group: "general", titleKey: "settings.groups.about", icon: Info },
  { id: "webdav", group: "sources", titleKey: "settings.sources.webdav", icon: Server },
  { id: "local", group: "sources", titleKey: "settings.sources.local", icon: HardDrive },
  { id: "downloads", group: "storage", titleKey: "settings.groups.downloads", icon: Download },
  { id: "cache", group: "storage", titleKey: "settings.groups.cache", icon: HardDrive },
  { id: "buffer", group: "storage", titleKey: "settings.groups.buffer", icon: Gauge },
];

/** Theme covers preview their own face instead of an icon. */
export const THEME_FACES = { light: Sun, dark: Moon };

/** One searchable option tile; `id` is also the `data-setting` hook the shell scrolls to. */
export interface SettingEntry {
  id: string;
  group: GroupId;
  subset: SubsetId;
  labelKey: string;
  /** Extra words a user may type instead of the label (both languages). */
  keywords: string[];
}

export const SETTINGS_INDEX: SettingEntry[] = [
  { id: "profile.nickname", group: "general", subset: "nickname", labelKey: "settings.profile.nickname", keywords: ["昵称", "名字", "nickname", "name"] },
  { id: "profile.avatar", group: "general", subset: "avatar", labelKey: "settings.profile.avatar", keywords: ["头像", "照片", "avatar", "picture"] },
  { id: "profile.sync", group: "general", subset: "sync", labelKey: "settings.profile.sync", keywords: ["同步", "刷新", "webdav", "sync", "refresh"] },
  { id: "appearance.theme", group: "general", subset: "theme", labelKey: "settings.groups.theme", keywords: ["风格", "主题", "亮", "暗", "深色", "theme", "dark", "light", "style"] },
  { id: "appearance.accent", group: "general", subset: "color", labelKey: "settings.groups.color", keywords: ["强调色", "主题色", "颜色", "accent", "color"] },
  { id: "appearance.language", group: "general", subset: "language", labelKey: "settings.groups.language", keywords: ["语言", "中文", "英文", "language", "locale"] },
  { id: "about.version", group: "general", subset: "about", labelKey: "settings.about.version", keywords: ["版本", "version", "版本号"] },
  { id: "about.author", group: "general", subset: "about", labelKey: "settings.about.author", keywords: ["作者", "author"] },
  { id: "sources.webdav", group: "sources", subset: "webdav", labelKey: "settings.sources.webdav", keywords: ["webdav", "云端", "远程", "server"] },
  { id: "sources.local", group: "sources", subset: "local", labelKey: "settings.sources.local", keywords: ["本地", "文件夹", "手机", "local", "folder"] },
  { id: "downloads.downloading", group: "storage", subset: "downloads", labelKey: "settings.downloads.downloading", keywords: ["正在下载", "进度", "downloading"] },
  { id: "downloads.downloaded", group: "storage", subset: "downloads", labelKey: "settings.downloads.downloaded", keywords: ["已下载", "downloaded"] },
  { id: "cache.concurrent", group: "storage", subset: "cache", labelKey: "settings.cache.concurrent", keywords: ["并发", "同时下载", "concurrent"] },
  { id: "cache.dir", group: "storage", subset: "cache", labelKey: "settings.cache.dir", keywords: ["缓存目录", "路径", "文件夹", "cache", "folder", "path"] },
  { id: "cache.pinned", group: "storage", subset: "cache", labelKey: "settings.cache.pinned", keywords: ["手动缓存", "pinned"] },
  { id: "cache.clear", group: "storage", subset: "cache", labelKey: "settings.cache.clear", keywords: ["清除", "清空", "清理", "clear", "clean"] },
  { id: "cache.stream", group: "storage", subset: "buffer", labelKey: "settings.cache.streamEnabled", keywords: ["流式", "缓冲", "stream", "buffer"] },
  { id: "cache.prefetch", group: "storage", subset: "buffer", labelKey: "settings.cache.prefetch", keywords: ["预读", "秒数", "prefetch"] },
  { id: "cache.usage", group: "storage", subset: "buffer", labelKey: "settings.cache.usage", keywords: ["占用", "用量", "usage"] },
];

export function findGroup(id: GroupId): SettingGroup | undefined {
  return SETTINGS_GROUPS.find((group) => group.id === id);
}

export function findSubset(id: SubsetId): SettingSubset | undefined {
  return SETTINGS_SUBSETS.find((subset) => subset.id === id);
}

/** Subsets of one group, in that group's own order. */
export function subsetsOf(id: GroupId): SettingSubset[] {
  const group = findGroup(id);
  if (!group) return [];
  return group.subsets
    .map((subset) => findSubset(subset))
    .filter((subset): subset is SettingSubset => !!subset);
}

/** How many covers a subset actually draws; the two source subsets count what
    the user has configured instead, so they stay at zero here. */
export const SUBSET_OPTIONS: Record<SubsetId, number> = {
  nickname: 1,
  avatar: 1,
  sync: 2,
  theme: 2,
  color: 6,
  language: 2,
  about: 2,
  webdav: 0,
  local: 0,
  downloads: 2,
  cache: 4,
  buffer: 3,
};

/** Option covers a group holds in total, printed under its level-one cover. */
export const GROUP_OPTIONS = SETTINGS_GROUPS.reduce<Record<string, number>>((acc, group) => {
  acc[group.id] = group.subsets.reduce((sum, subset) => sum + SUBSET_OPTIONS[subset], 0);
  return acc;
}, {}) as Record<GroupId, number>;
