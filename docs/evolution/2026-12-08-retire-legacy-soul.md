# Retiring the legacy Soul prototype

The prototype supplied a local store, governance and command-line tools while Self Runtime integration was being developed. Once Self Runtime owned authorization and canonical writes, running both paths in the same plugin kept two identity and storage models alive. The owner examined a compatibility notice and chose to retire the prototype directly.

The public package remains the DSH installation point. The new configuration boundary lets existing operators keep their data with their validated historical versions and set up Self Runtime independently. Automatic binding, isolation across two sessions and recall after Runtime restart remain pending owner verification. The owner authorized this candidate while that verification is pending. [Decision](../adr/0006-retire-legacy-soul.md) · [Historical source and documentation](https://github.com/zuohaisu/dsh-ai-soul/tree/62b445cd80ab1c8077c8aa01e78ed74ef019a6fd)
