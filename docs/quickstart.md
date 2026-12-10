# Install AI Soul in a DSH profile

Use a new isolated DSH profile and a supported DSH installation. Ask an authorized operator for the verified plugin package, matching private `@self-model/runtime-sdk` package, and a pre-provisioned synthetic individual and grant. The [operator walkthrough](self-runtime-dsh.md#single-individual-engineering-reproduction-synthetic-single) records the tested SDK and DSH versions, mode configuration and verification steps.

## Install through DSH

Set `PLUGIN_TGZ` and `SDK_TGZ` to the absolute paths of the verified packages. Run the following with the isolated DSH home selected.

```sh
dsh plugin --profile sdk-minimal add --offline "$PLUGIN_TGZ" "$SDK_TGZ"
```

Configure the `ai-soul` plugin with the `selfRuntime` section, using `synthetic-single` for the pre-authorized single-individual profile. Provision the scoped credential through `DSH_SOUL_SELF_RUNTIME_TOKEN`. Use distinct absolute paths for the private DSH host metadata and canonical Runtime directory.

Launch the intended DSH surface with this profile and verify session binding and receipts using the [DSH procedure](self-runtime-dsh.md). In DSH Web, check the name in the current root conversation header after an authorized turn. When the Runtime grant carries the `renameIndividual` capability, the owner can set that name with `/ai-soul-rename <name>`; the command writes only through the Runtime's governed rename commit.

## Legacy configuration

| Code | What to do |
| --- | --- |
| `DSH_AI_SOUL_LEGACY_PROFILE` | Keep the existing profile and data with your pinned legacy versions. Set up a separate Self Runtime profile. |
| `DSH_AI_SOUL_MIXED_PROFILE` | Keep the old configuration intact and configure Self Runtime separately. |
| `DSH_AI_SOUL_RUNTIME_NOT_CONFIGURED` | Ask the operator to set up an explicit Self Runtime profile and grant. |

[Retirement and data boundary](adr/0006-retire-legacy-soul.md)
