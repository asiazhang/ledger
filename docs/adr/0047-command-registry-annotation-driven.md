# ADR-0047: 命令注册单一来源——`build.rs` 注解即注册与 TS 双向全等校验

- 状态：已接受
- 日期：2026-09-01（收敛：2026-12-07）
- 关联：ADR-0083（Bun 守门脚本运行时）

## 现行决策

1. **`build.rs` 编译期扫 `#[tauri::command]` 注解即注册**：在编译期从命令目录提取裸 `#[tauri::command]` + 紧随 `pub [async] fn` 生成注册表，彻底删除手工维护清单，保证生成物永远新鲜且零提交。
2. **扫描器 fail loud**：遇带参注解、条件编译属性、跨文件重名或空结果即在 `build.rs` panic 阻断构建；未来扩展属性须同步扩展 `build.rs` 与 `check-commands.ts`。
3. **TS 双向全等校验（命令名 + 请求腿参数键名）**：`check-commands.ts`（掩码注释后识别字面量命令名与 lowerCamelCase 请求键）与 Rust 注解集双向全等，任一侧孤儿非零退出（零白名单例外）。

## 已验证不可行的 Rust/Tauri 替代方案（防重提）

- **`generate_handler!` 嵌套分域宏**：`generate_handler!` 为 proc_macro，不会先行展开嵌套宏、直接解析失败。
- **分域 handler 链式分派**：`Invoke` 按值单次消费，未匹配分支无法透传给下一个 handler 过 move 检查。
- **`inventory` 运行时收集 / 脚本生成提交**：前者违背编译期展开且引入运行时开销，后者需额外「生成物新鲜度」门禁且 diff 零增量信息。
