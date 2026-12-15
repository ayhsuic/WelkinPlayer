/**
 * Settings tree: one root cover → the group rail ("子集") → the group's option
 * tiles. Flat by design: the former four tabs are gone, so a group is the only
 * thing the shell tracks. Adding a group or an option here is the only edit
 * needed for it to appear, be searchable and be breadcrumbed.
 */
import type { Component } from "vue";
import { CloudDownload, Gauge, HardDrive, HardDriveDownload, Info, Languages, Moon, Palette, RefreshCw, Server, Sun, Type, User } from "@lucide/vue";

export type GroupId =
  | "profile"
  | "theme"
  | "color"
  | "language"
  | "downloads"
  | "about"
  | "cacheDir"
  | "stream"
  | "sources"
  | "sync"
  | "lyricFetch"
  | "lyricDisplay";

export interface SettingGroup {
  id: GroupId;
  titleKey: string;
  icon: Component;
}

/** Level two, in display order. Every group owns one square cover here. */
export const SETTINGS_GROUPS: SettingGroup[] = [
  { id: "profile", titleKey: "settings.groups.profile", icon: User },
  { id: "theme", titleKey: "settings.groups.theme", icon: Sun },
  { id: "color", titleKey: "settings.groups.color", icon: Palette },
  { id: "language", titleKey: "settings.groups.language", icon: Languages },
  { id: "downloads", titleKey: "settings.groups.download", icon: HardDriveDownload },
  { id: "about", titleKey: "settings.groups.about", icon: Info },
  { id: "cacheDir", titleKey: "settings.groups.cacheDir", icon: HardDrive },
  { id: "stream", titleKey: "settings.groups.stream", icon: Gauge },
  { id: "sources", titleKey: "settings.groups.sources", icon: Server },
  { id: "sync", titleKey: "settings.groups.sync", icon: RefreshCw },
  { id: "lyricFetch", titleKey: "settings.groups.lyricFetch", icon: CloudDownload },
  { id: "lyricDisplay", titleKey: "settings.groups.lyricDisplay", icon: Type },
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
  { id: "profile.cloud", group: "profile", labelKey: "settings.rows.cloudSync", keywords: ["云端", "同步", "cloud", "sync"] },
  { id: "appearance.theme", group: "theme", labelKey: "settings.groups.theme", keywords: ["主题", "亮", "暗", "深色", "theme", "dark", "light"] },
  { id: "appearance.accent", group: "color", labelKey: "settings.groups.color", keywords: ["强调色", "主题色", "颜色", "accent", "color"] },
  { id: "appearance.language", group: "language", labelKey: "settings.groups.language", keywords: ["语言", "中文", "英文", "language", "locale"] },
  { id: "downloads.downloading", group: "downloads", labelKey: "settings.downloads.downloading", keywords: ["正在下载", "进度", "downloading"] },
  { id: "downloads.downloaded", group: "downloads", labelKey: "settings.downloads.downloaded", keywords: ["已下载", "缓存", "downloaded", "cached"] },
  { id: "cache.concurrent", group: "downloads", labelKey: "settings.cache.concurrent", keywords: ["并发", "同时下载", "concurrent"] },
  { id: "about.version", group: "about", labelKey: "settings.about.version", keywords: ["版本", "version", "版本号"] },
  { id: "about.author", group: "about", labelKey: "settings.about.author", keywords: ["作者", "author"] },
  { id: "cache.dir", group: "cacheDir", labelKey: "settings.cache.dir", keywords: ["缓存目录", "路径", "文件夹", "cache", "folder", "path"] },
  { id: "cache.stream", group: "stream", labelKey: "settings.cache.streamEnabled", keywords: ["流式", "缓冲", "预读", "stream", "buffer"] },
  { id: "cache.usage", group: "stream", labelKey: "settings.cache.usage", keywords: ["占用", "用量", "usage"] },
  { id: "cache.prefetch", group: "stream", labelKey: "settings.cache.prefetch", keywords: ["预读", "秒数", "prefetch"] },
  { id: "cache.pinned", group: "cacheDir", labelKey: "settings.cache.pinned", keywords: ["手动缓存", "pinned"] },
  { id: "cache.clear", group: "cacheDir", labelKey: "settings.cache.clear", keywords: ["清除", "清空", "清理", "clear", "clean"] },
  { id: "sources.list", group: "sources", labelKey: "settings.sources.title", keywords: ["来源", "webdav", "本地", "文件夹", "source"] },
  { id: "sources.syncTarget", group: "sync", labelKey: "settings.rows.syncTarget", keywords: ["同步位置", "同步目标", "sync target"] },
  { id: "sources.cloud", group: "sync", labelKey: "settings.rows.cloudStatus", keywords: ["云端", "同步状态", "cloud"] },
  { id: "lyrics.enabled", group: "lyricFetch", labelKey: "settings.lyrics.enable", keywords: ["启用歌词", "歌词开关", "lyrics"] },
  { id: "lyrics.providers", group: "lyricFetch", labelKey: "settings.lyrics.providers", keywords: ["歌词源", "网易云", "qq", "amll", "provider"] },
  { id: "lyrics.blur", group: "lyricDisplay", labelKey: "settings.lyrics.blur", keywords: ["模糊", "封面背景", "blur"] },
  { id: "lyrics.classic", group: "lyricDisplay", labelKey: "settings.lyrics.classicTitle", keywords: ["字号", "字重", "行距", "字体", "注音", "翻译", "font", "size", "ruby"] },
];

export function findGroup(id: GroupId): SettingGroup | undefined {
  return SETTINGS_GROUPS.find((group) => group.id === id);
}

/** How many option tiles a group shows, printed under its level-two cover. */
export const GROUP_OPTIONS: Record<GroupId, number> = {
  profile: 1,
  theme: 2,
  color: 6,
  language: 2,
  downloads: 3,
  about: 2,
  cacheDir: 3,
  stream: 3,
  sources: 1,
  sync: 2,
  lyricFetch: 2,
  lyricDisplay: 2,
};
