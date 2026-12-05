/**
 * Settings tree: category (the four former tabs) → group (a card of related
 * settings) → row (one concrete setting). The shell in `SettingsView` walks this
 * tree as a drill-down trail, so adding a category or a group here is the only
 * edit needed for it to appear, be searchable and be breadcrumbed.
 */
import type { Component } from "vue";
import { CloudDownload, Download, Gauge, HardDrive, HardDriveDownload, Info, Mic2, Palette, Play, RefreshCw, Server, SlidersHorizontal, Trash2, Type, User } from "@lucide/vue";

export type CategoryId = "general" | "playback" | "sources" | "lyrics";

export interface SettingGroup {
  id: string;
  titleKey: string;
  icon: Component;
}

export interface SettingCategory {
  id: CategoryId;
  titleKey: string;
  icon: Component;
  /** Short line under the cover title, e.g. what the category owns. */
  descKey: string;
  groups: SettingGroup[];
}

export const SETTINGS_CATEGORIES: SettingCategory[] = [
  {
    id: "general",
    titleKey: "settings.tabs.general",
    icon: SlidersHorizontal,
    descKey: "settings.profile.title",
    groups: [
      { id: "profile", titleKey: "settings.groups.profile", icon: User },
      { id: "appearance", titleKey: "settings.groups.appearance", icon: Palette },
      { id: "downloads", titleKey: "settings.groups.downloads", icon: HardDriveDownload },
      { id: "about", titleKey: "settings.groups.about", icon: Info },
    ],
  },
  {
    id: "playback",
    titleKey: "settings.tabs.playback",
    icon: Play,
    descKey: "settings.cache.title",
    groups: [
      { id: "cacheDir", titleKey: "settings.groups.cacheDir", icon: HardDrive },
      { id: "stream", titleKey: "settings.groups.stream", icon: Gauge },
      { id: "download", titleKey: "settings.groups.download", icon: Download },
      { id: "storage", titleKey: "settings.groups.storage", icon: Trash2 },
    ],
  },
  {
    id: "sources",
    titleKey: "settings.tabs.sources",
    icon: Server,
    descKey: "settings.sources.title",
    groups: [
      { id: "sources", titleKey: "settings.groups.sources", icon: Server },
      { id: "sync", titleKey: "settings.groups.sync", icon: RefreshCw },
    ],
  },
  {
    id: "lyrics",
    titleKey: "settings.tabs.lyrics",
    icon: Mic2,
    descKey: "settings.lyrics.title",
    groups: [
      { id: "lyricFetch", titleKey: "settings.groups.lyricFetch", icon: CloudDownload },
      { id: "lyricDisplay", titleKey: "settings.groups.lyricDisplay", icon: Type },
    ],
  },
];

/** One searchable setting row; `id` is also the `data-setting` hook the shell scrolls to. */
export interface SettingEntry {
  id: string;
  category: CategoryId;
  group: string;
  labelKey: string;
  /** Extra words a user may type instead of the label (both languages). */
  keywords: string[];
}

export const SETTINGS_INDEX: SettingEntry[] = [
  { id: "profile.nickname", category: "general", group: "profile", labelKey: "settings.profile.nickname", keywords: ["昵称", "名字", "nickname", "name"] },
  { id: "profile.cloud", category: "general", group: "profile", labelKey: "settings.rows.cloudSync", keywords: ["云端", "同步", "cloud", "sync"] },
  { id: "appearance.theme", category: "general", group: "appearance", labelKey: "theme.label", keywords: ["主题", "亮", "暗", "深色", "theme", "dark", "light"] },
  { id: "appearance.accent", category: "general", group: "appearance", labelKey: "accent.label", keywords: ["强调色", "主题色", "颜色", "accent", "color"] },
  { id: "appearance.language", category: "general", group: "appearance", labelKey: "language.label", keywords: ["语言", "中文", "英文", "language", "locale"] },
  { id: "downloads.downloading", category: "general", group: "downloads", labelKey: "settings.downloads.downloading", keywords: ["正在下载", "进度", "downloading"] },
  { id: "downloads.downloaded", category: "general", group: "downloads", labelKey: "settings.downloads.downloaded", keywords: ["已下载", "缓存", "downloaded", "cached"] },
  { id: "about.version", category: "general", group: "about", labelKey: "settings.about.version", keywords: ["版本", "version", "版本号"] },
  { id: "about.author", category: "general", group: "about", labelKey: "settings.about.author", keywords: ["作者", "author"] },
  { id: "cache.dir", category: "playback", group: "cacheDir", labelKey: "settings.cache.dir", keywords: ["缓存目录", "路径", "文件夹", "cache", "folder", "path"] },
  { id: "cache.stream", category: "playback", group: "stream", labelKey: "settings.cache.streamEnabled", keywords: ["流式", "缓冲", "预读", "stream", "buffer"] },
  { id: "cache.usage", category: "playback", group: "stream", labelKey: "settings.cache.streamUsed", keywords: ["占用", "用量", "usage"] },
  { id: "cache.prefetch", category: "playback", group: "stream", labelKey: "settings.cache.prefetch", keywords: ["预读", "秒数", "prefetch"] },
  { id: "cache.concurrent", category: "playback", group: "download", labelKey: "settings.cache.concurrent", keywords: ["并发", "同时下载", "concurrent"] },
  { id: "cache.pinned", category: "playback", group: "storage", labelKey: "settings.cache.pinned", keywords: ["手动缓存", "pinned"] },
  { id: "cache.clear", category: "playback", group: "storage", labelKey: "settings.cache.clear", keywords: ["清除", "清空", "清理", "clear", "clean"] },
  { id: "sources.list", category: "sources", group: "sources", labelKey: "settings.sources.title", keywords: ["来源", "webdav", "本地", "文件夹", "source"] },
  { id: "sources.syncTarget", category: "sources", group: "sync", labelKey: "settings.rows.syncTarget", keywords: ["同步位置", "同步目标", "sync target"] },
  { id: "sources.cloud", category: "sources", group: "sync", labelKey: "settings.rows.cloudStatus", keywords: ["云端", "同步状态", "cloud"] },
  { id: "lyrics.enabled", category: "lyrics", group: "lyricFetch", labelKey: "settings.lyrics.enable", keywords: ["启用歌词", "歌词开关", "lyrics"] },
  { id: "lyrics.providers", category: "lyrics", group: "lyricFetch", labelKey: "settings.lyrics.providers", keywords: ["歌词源", "网易云", "qq", "amll", "provider"] },
  { id: "lyrics.blur", category: "lyrics", group: "lyricDisplay", labelKey: "settings.lyrics.blur", keywords: ["模糊", "封面背景", "blur"] },
  { id: "lyrics.classic", category: "lyrics", group: "lyricDisplay", labelKey: "settings.lyrics.classicTitle", keywords: ["字号", "字重", "行距", "字体", "注音", "翻译", "font", "size", "ruby"] },
];

export function findCategory(id: CategoryId): SettingCategory | undefined {
  return SETTINGS_CATEGORIES.find((category) => category.id === id);
}

export function findGroup(category: CategoryId, groupId: string): SettingGroup | undefined {
  return findCategory(category)?.groups.find((group) => group.id === groupId);
}
