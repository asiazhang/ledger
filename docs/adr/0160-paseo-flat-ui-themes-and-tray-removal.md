# ADR-0160: 单轴扁平界面主题（沿用 Paseo 9 套 + 默认琥珀归位 `system`）与移除系统托盘

- 状态：已接受
- 日期：2026-12-30
- 关联：ADR-0017（轻量设置项设备级落点）、ADR-0088（移动端适配）、ADR-0157（NSH 单一发布轨，演进单一 `theme.json` 口径）

## 背景

`app/` 此前仅提供「深色 / 浅色」二选一下拉框（底层依赖静态 `app/theme.json` 与 `setColorScheme`），且在多个图标与图表模块中硬编码了琥珀主题色值；同时 `nsh`（现 `>=0.12.0, <0.13`）已原生支持运行时 `setTheme({ cssVars } | null)`、`token(name)` 响应式读令牌及 `setColorScheme("light" | "dark" | "system")`。用户希望参考 Paseo 官方内置的 9 套主题风格，提供可视化预览卡片供自由切换，并确认不再需要桌面端系统托盘菜单与最小化到托盘行为。

## 决策

1. **单轴扁平主题列表（9 套，严格对齐 `getpaseo/paseo` 官方内置目录）**：
   - 不做「明暗模式 × 配色风格」双轴正交矩阵，每套主题直接绑定固定明/暗极性与色板：
     - `system`（界面展示文案「默认」/ `Default`）：**保留 Ledger 现有默认琥珀风格**作为 `system` 的浅/深双色板（OS 浅色 → 琥珀浅，OS 深色 → 琥珀深），保持 `theme.json` 首帧渲染一致。
     - 其余 8 套严格对齐 `getpaseo/paseo` 内置主题：`light`（浅色）、`dark`（深色 · Paseo 绿灰）、`zinc`（中性灰）、`midnight`（午夜蓝）、`claude`（暖棕橙）、`ghostty`（石板蓝）、`nikus`（暖炭金）、`pureBlack`（OLED 纯黑）。
2. **仅切换色板、保持骨架与金融语义极性不变**：
   - 仅通过 `setTheme` 切换 `cssVars` 色板与统一圆角令牌（`RADIUS_VARS`：`radius`、`radius-card`、`radius-control`、`radius-small`，保持 `32px` 紧凑控件、字号与布局密度不变）；暂不新增独立 `sidebar` 色槽，侧边栏继续复用 `card` 与 `border` 令牌。
   - 令牌角色语义映射：Paseo 每套主题的 `accent` / `accentForeground` 映射为 Ledger 的 `primary` / `primary-foreground` / `ring`；`surface0` / `surface1` / `surface2` / `surface3` 映射为 `background` / `card` / `popover`+`secondary`+`muted` / `accent`（hover）；`foreground` / `foregroundMuted` / `destructive` 对应同名语义槽，边框按 Paseo 对比度阶梯推导。
   - 9 类交易语义色与盈亏色（红涨绿跌）角色与极性绝对不变，允许按明/暗背景微调明度保持可读性；报表分类 12 色盘保持全局统一以维持用户颜色记忆（仅未分类色随 `muted-foreground` 切换）。
   - 全部硬编码的界面/图标/图表骨架色（`theme`、`plot`、`ActionIcon`、`NavIcon`、`EyeIcon`、`AiActivitySpinner`）统一收口至活跃主题定义或 `token()` 响应式读取。
3. **内置预设、轻量设置项与入口交互**：
   - V1 仅提供上述内置 9 套主题，不引入自定义 `theme.json` 导入或第三方插件体系（底层复用 `nsh` 的 `{ cssVars }` 结构，保留后续扩展余地）。
   - 主题选择归为设备级**轻量设置项**（ADR-0017，仅本机 `nsh` `Storage` 持久化、即时生效、不进 `app_settings`、不随备份或同步迁移）。新安装默认 `system`；老用户旧 `appearance` 存储值 `"light"` / `"dark"` 兼容映射至对应默认浅/深主题。
   - 设置入口放在「设置 → 通用」的「外观」区块，采用参考 Paseo `theme-picker` 的迷你界面预览卡片网格（桌面 5 列 / 紧凑 3 列，左侧窄侧边栏 + 右侧标题/正文线 + 右下角强调色块，`system` 为左浅右深对半拼图），点击即时生效并由 `primary` 描边指示当前项。
   - 移动端抽屉保留快捷明暗切换按钮：任意深色主题切至 `light` 并记住刚才的深色 ID，`light` 切回记忆的深色（无记忆回 `dark`），`system` 按当前实际明暗反向切至 `light` / `dark`。
4. **同步移除系统托盘功能（独立提交）**：
   - 桌面端不再创建系统托盘图标与托盘菜单，同时移除「关闭窗口：最小化到托盘 / 退出应用」策略设置；关闭主窗口统一走未保存/活跃 AI 确认后退出，`showMainWindow` 仅保留给 macOS Dock `reopen`。
   - 该移除在实现阶段独立成提交，不与主题功能变更混杂。
5. **文档落盘边界**：
   - 词汇表词条「界面主题（UI Theme）」已随实现补入 `docs/contexts/CONTEXT-reference-settings.md`。

## 备选与否决

- **「明暗模式 × 配色风格」双轴正交矩阵**：用户明确偏好单轴扁平主题列表，且 Paseo 官方只有 1 套浅色（`light`）与 7 套深色，双轴矩阵会人为制造大量无来源浅色变体并增加选择复杂度，否决。
- **保留旧琥珀色并额外增加为第 10/11 套，或直接删除旧琥珀色改用 `pureBlack` 作为 `system` 深色端**：直接删掉默认风格会破坏老用户视觉连续性与首帧 `theme.json`；把旧琥珀收编为 `system`（界面展示文案「默认」）既保留原有默认风格，又严格维持 9 套列表长度，故采用此方案。
- **照字面映射 Paseo 的黑白 `primary` 到 Ledger `primary`**：会导致各深色主题的主按钮、选中 Tab 与高亮图标全部变成黑白、丧失主题辨识度，否决。
- **连带切换圆角 / 字号 / 紧凑度，或引入第三方主题插件生态**：前者牵动 979 处硬编码圆角且冲击 ADR-0155 布局密度，后者大幅扩大验证与安全边界，V1 否决。
- **仅移除托盘菜单而保留「最小化到托盘」设置**：无托盘图标后窗口隐藏将失去常规恢复入口，必须一并移除。
- **将界面主题升格为账本级同步设置**：纯视觉偏好随设备屏幕与个人习惯变化，违反 ADR-0017 归口判据，否决。
