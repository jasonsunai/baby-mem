# cloudfunctions

微信云函数目录。

通过微信开发者工具独立部署以下六个云函数：

- `auth`
- `babySpace`
- `member`
- `invite`
- `record`
- `summary`

业务动作见 [技术架构](../../docs/ARCHITECTURE.md)。每个函数都提供用于连通性检查的 `ping`，并使用统一返回格式：

```json
{
  "ok": true,
  "data": {},
  "error": null
}
```
