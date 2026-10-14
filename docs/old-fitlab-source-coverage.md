# Old FitLab source coverage and citation fingerprints

This is the source ledger for [the interaction spec](old-fitlab-interactions.md), not a runtime acceptance report. Paths are relative to `D:/AI/GPT6/EVE-FitLab`. SHA-256 is over exact on-disk bytes on 2026-10-15; line counts are physical text lines. The old HEAD is `adba8f9b5ef54dc3e0cab5dc00263c469680507f`, but public source is modified/additional. Fingerprints make the cited edition identifiable without changing or copying old source.

Root coverage assigns all **99 root `.js` files** to an interaction chapter or an explicit dependency/dormant/dropped category. Generated catalogs/vendor files are classified from their declarations/import role, not an exhaustive per-record audit. `sandbox-preview-data.js` is accounted for by filename, line count and fingerprint; its prerecorded payload was not inspected for interaction behavior. The dropped easter egg has no spec. A file's presence/hash is not evidence that its feature runs or that a deployed bundle is identical.

## Classification key

| Key | Coverage/classification | Chapter |
| --- | --- | --- |
| F | fitting UI/admission/presentation | [fitting](old-fitlab-fitting.md) |
| C | character/plan UI | [characters-plans](old-fitlab-characters-plans.md) |
| O | other app UI/service projection | [other-areas](old-fitlab-other-areas.md) |
| X | sharing/import UI and encoding | [exchange](old-fitlab-exchange.md) |
| E | independent sandbox UI | [extra-surfaces](old-fitlab-extra-surfaces.md) |
| S | support dependency, no independent entry | [fitting](old-fitlab-fitting.md) |
| G | generated catalog/localization/art dependency, not independent flow | [characters-plans](old-fitlab-characters-plans.md) |
| V | QR vendor dependency | [exchange](old-fitlab-exchange.md) |
| D | dormant UI export; no current main caller found | [characters-plans](old-fitlab-characters-plans.md) |
| P | static replay dependency; sample data not inspected | [extra-surfaces](old-fitlab-extra-surfaces.md) |
| U | public website constants dependency | [other-areas](old-fitlab-other-areas.md) |
| R | dropped by owner; no interaction spec | [interactions](old-fitlab-interactions.md) |

## All root JavaScript files

Each row's path and line count identify the corresponding source range `path:1–N`; detailed claims cite narrower ranges in the chapter. Supporting modules are not promoted into invented screen entry points.

| Old source | Class | Lines | SHA-256 |
| --- | --- | --- | --- |
| `abyssal-library.js` | O | 46 | `5701c661442803e64a56ebefdddc86a6f0c15f4157f17b2184cfb44764045532` |
| `abyssal-workbench.js` | O | 108 | `10f29311c92fd754ffc77d80d043a465a2d487cc061d9b5af2b8715022bf1407` |
| `after-hours-ui.js` | R | 9 | `133c9829bd43bd89d331eb3023b30bf5023877818aa0ceb0cd48b242c7e5db98` |
| `analysis-status.js` | S | 10 | `ac020fe8d15343029c03bc10ec2fee80d23b748ce66d4e32bc51944c1ba80112` |
| `app-announcements.js` | O | 64 | `2498419cb9893203d2cfeee7689f6fca60cecf2c8c8d408444cef7ea3c40b5b5` |
| `app-updates.js` | O | 37 | `fde7a483308ffcf0a100a34c8ae266a1880ab6fc919d60e6bb1a872a2bd8b85f` |
| `app.js` | F | 967 | `0389527ecbe95cd03ee31e13779fc440c164a7a0720a5190479f0411a9368f88` |
| `booster-catalog.js` | G | 2 | `ce6bf0e9c86e0e15d6d8c62a12bee3dade7ae390cfbaab40b0b2ee6a91f20393` |
| `capability-discovery.js` | O | 21 | `dc95e75c19b14986b44f52c58d4f6234811bade1d38fbcae86b3a8f43ad78ce2` |
| `capacitor-chart.js` | F | 80 | `e2055630069ebe82eed80ee48281dfadcc7f1aa0e5af34420291b61086f1bd25` |
| `character-manager.js` | C | 172 | `2059f59dea195a46282270e759d63c0bd9e338df821148652f77a7b6fd13d470` |
| `character-skill-levels.js` | C | 14 | `f0a6e86e07c0074d37288358f60298b5b99a317b859970ed38eb2f251a5ca24f` |
| `compact-share-frame.js` | X | 34 | `dc7156d22de4c956ad161e93ac5f85f4f8f06dbe45d04e84a5c4fe80fcae522b` |
| `compact-share.js` | X | 102 | `380e5009289a579ee17bac378cdcb3d7e0990b41458f1ae9cfdd921b009b9c45` |
| `crystal-stock.js` | F | 38 | `7513d72fe1ab96f1a740d9b07041bfb6d90c5093b0fc19c77bcef7b70ed67e09` |
| `defense-profile.js` | F | 42 | `57f8b246cf9641fa79975892ee404d8a82e2129b19cb3566cdebb0063e43c258` |
| `deferred-details.js` | S | 11 | `3c1d9207358c3603c787fba6a1bb5e6de1450ad8e4134dcccb2684ce9ada562d` |
| `dom-patch.js` | S | 20 | `84275506fcb795185a4ff78cbf33d3c0716b8c5853ba5b8177a08e2e6dc850d6` |
| `download-center.js` | O | 69 | `d1b715bc670f70496b3dbaab2571391c1fd3e9867677903f890850d832d0b175` |
| `dps-chart.js` | F | 58 | `3893eeacb0d72c19d6c31ce36b43275a5b15865e8138e827e4c1b1ffa5f671d6` |
| `drone-stacks.js` | F | 9 | `30a95801893d9080572c36a4f41731c2086ed60cb020165539c9fec5ea73f2c8` |
| `engine-view.js` | F | 103 | `92a74a0525694ef28c8460a7c5b51a736f3f1f7cc6438b06b15ec20fba5a347e` |
| `explanations.js` | F | 134 | `3d449151cceb027749faa7a7cb1054829bba53c6b5148b1a2a742b31e4aed7de` |
| `extended-stats.js` | F | 30 | `748ad6cf70d61204d1f22df88f2a0eb277c02ada94c752bd0a146af394dc2aa9` |
| `fighter-output-selection.js` | O | 32 | `47773f2d2d9eb3aa57d4b9d222c446c82a6bf4215def37f4eb332bf657c87d6e` |
| `fighter-ui.js` | O | 174 | `8b90c2b1a80b2d0c60256a989d7d20f0745ecc60e68a146152e0bbfa2c61f86b` |
| `fighter-validation.js` | O | 10 | `913d2e16195cfc28dab2b28aec6ba648685c185071a3b176821add7134f13937` |
| `fit-binary.js` | X | 26 | `45857ccd2443b45e7183028cffb74746c16d0393f0706a9d154b003810a7a4fb` |
| `fit-image-code.js` | X | 58 | `26036dc0c5d4c9bf0a9f89a9547a101ae488b57913dffed6015dcfd42010b861` |
| `fit-package-ui.js` | X | 32 | `bca6af4c765850e2fcc02bbfedfe5d2977f26bf9ae643ccc86637b949fc19fdd` |
| `fit-save-controller.js` | F | 29 | `3cac4817fa8907ebec0a0ced1ca6ef690d879f346b0543da9b821a9542b64b78` |
| `fit-tag-input.js` | F | 17 | `b29092b44bef7928eb8a8b4578281cdc5bef98942fa0084ba60a0a2bfad5027f` |
| `fit-text-export.js` | X | 9 | `d0a5aa0331697fb61b7ad30cbb7e220e140021be95f63124ce4803e245c74c1b` |
| `fitting-edit-snapshot.js` | F | 18 | `10e94e9bd7621fcab91a8f3f50842f69c89ad49aff9a970cf8bfdd79067f0fb5` |
| `i18n.js` | O | 489 | `09d1db888e44eeacab3a757d02c870907b0686444d2d78abaf56947b8230626b` |
| `image-import.js` | X | 32 | `8b0a7c020c4c7fa1a72a54e40291b12b662f76b4a8af6c4867b0e939877bf2bb` |
| `implant-catalog.js` | G | 2 | `fc8102f03ee449cc00780cfbeec79dc474b153bbf1d242f8a6879c914cff4df6` |
| `implant-editor.js` | D | 43 | `ba59c31138446d1d272e9ffc934b2fedc4d672bb43bf175c044ec132165c7561` |
| `implant-sets.js` | C | 15 | `a1bc7e635e6700b75a51ebb49551cd9ea16cf1c10296312e471e6874ed27b347` |
| `installation-limits.js` | F | 16 | `2641c40da4e8ff91d51253bfb90448161c97a8d0ff147f45c2dd2e0e3774065e` |
| `item-info.js` | O | 57 | `dad25bbef3fd5dbb9a5700a05a197698c4cd8fa56153a3db766d514d72446390` |
| `item-price.js` | O | 12 | `a57c275bd3172af855e98f863de18caac0ebcf53d9e512b37edc1dec5abb659a` |
| `library-tree.js` | F | 65 | `3586a51f9a197e12f3f9f85b416347102e962b144f68e02795e7b3f46cc445a4` |
| `loadout-catalog.js` | G | 7 | `099f3828154cd0d1afd2a7a644eccdf18235af857edbd0acdb859efc2a4d2276` |
| `loadout-item-info.js` | G | 3 | `e265da5a8e97ecc07cecbc65cc8a3c42e404b2c4953b6497d7f523a602b04c97` |
| `loadout-manager.js` | C | 265 | `f5c6f7dd32238bf6b475402fc299c3490873e80bc53bd881c35fd01eacbc81e2` |
| `locale-overrides.js` | G | 2 | `ffc91c20f0b258b19ca7241bf48b667d277ef6d5101b945613c74f9bc4ccf852` |
| `locale-vendor.js` | G | 1 | `c234785ea3ca771bc3c33e447949f4bdd4bae3a17853505459373cfb3d50a0ac` |
| `localized-diagnostics.js` | S | 29 | `153cca0835f2e443012dad40d1b1ff36529c74101d29d1261bca9c134a1c291a` |
| `module-state.js` | F | 6 | `30853f6232ac0d9afc85114b187df3bcfd5ad7174e0dc76de95a721393715eae` |
| `mutation-material-picker.js` | O | 59 | `47319aa3f515722ab2eb64ff772b57c08ec062ad7ae77bba9aa0cfa3fc368a4d` |
| `native-attribute-detail.js` | O | 16 | `c86398d2e6e345c789eaa2aedfb1e609c37154542a39dc93807a0549001ae3e7` |
| `native-capacitor-chart.js` | F | 24 | `d2326472af3920d64cdfda2244c736d68d091c1abd81f48a6eb4f58d2d28af8a` |
| `native-capacitor-view.js` | F | 53 | `3341fcb401db4899007e50758811ca62f3935b0815464a41ac2fb74dc5b53542` |
| `native-edit-history.js` | F | 109 | `3e6a8b8285df1c6c324b9cf7eca58833880e15f10eef8ddf5e019beadfc5e82d` |
| `native-panel-detail.js` | F | 46 | `4d669f7fd38fa344ff99039456c641c24d83a9e366011e2893e4ef7b81d1c5ee` |
| `native-share-image.js` | X | 115 | `cd9fcc3c54aff85cdf1a9044e9ddb96e522a51372abd2279c133c53759028a49` |
| `nengine-output-view.js` | F | 42 | `11e1ad2688cc29bf1b1fd63b7d1a2e2a45b5bab838d0b0e21f3c40e8557938cd` |
| `nengine-view.js` | F | 100 | `8dbd8558acf0bd2ed2be482605bdf00af158df452cfee59fb4ec182c461f5359` |
| `pilot-avatar-editor.js` | C | 16 | `cae69fe271194a93b7e1235c013978762e94b028aa3fe7eab1c133b90651e55d` |
| `pilot-folders.js` | C | 35 | `48293e301f5183056862c4efe4015343fc63dcd060c046b03078f7afa165b95d` |
| `pilot-picker.js` | C | 45 | `6e49ed5cf0a6aae4166293b4c3743afbcae06589fcb54ea582c0a62e6bd2c3bb` |
| `pilot-portrait.js` | C | 37 | `875977a90cb6510ba93d6dd96e50e1f10df344442f9707ee30c9b896b15e3d0f` |
| `plan-affix-float.js` | C | 57 | `eded8b7c048e5ea40d5844f4fc91bfc4ebdb3ff7e49cc1a7e427d11a38312e58` |
| `plan-affixes.js` | C | 27 | `5734b78c703bae88a6042cabe02e7b1107769f4f5fab56a88456387e844afc73` |
| `plan-attribute-inspection.js` | O | 18 | `07dfb83abb089668c80c08abc2661e3fee5f1eff9e548153dd63b7cf7b967987` |
| `plan-browser.js` | C | 60 | `95c018d58a99f5ab111d160d3c8cf88b4313741d71a31114382d65ab8c337f62` |
| `plan-library-tree.js` | C | 80 | `78cf798e54388e036c4e042b566502a0c5c22a650b1e3a3840e78844d454eb08` |
| `plan-resize.js` | C | 26 | `44b7c85abf9571ef70407aebca3c7b4e88fef02cc02a0c9e23e27c79644c4a02` |
| `plan-share-code.js` | X | 26 | `ace040dd704d18867e3a8926469388b37ec9ee78a20572ea402e790bf83dc6d8` |
| `plan-share.js` | X | 77 | `e09e8935cbfe1d94db51dddeda0825ee0e242201c7caf54cc3588352c0094368` |
| `qr-vendor.js` | V | 8 | `944111a54d667b4a2d51f3dbfc46343a2674a5b0dec960a9c4fd05d5024f577d` |
| `request-cache.js` | S | 11 | `9fc4206922d7f73c46133dac6d59954b04d04683362ce9dccd43bc5ad0ddb6e7` |
| `sandbox-preview-data.js` | P | 1 | `1503beec230d4ee99e8232845330621a2a9e96cf4b249b1032f0419b0996b1a2` |
| `sandbox-preview-entry.js` | E | 10 | `9c529b86bae820bb36c9904ed162d71ba9bbe5d9b9ed19287529b601194ae0bc` |
| `sandbox-preview.js` | E | 57 | `4e6584f9ace2de9db593dd5155d421fcabd0938645a31d1e5729aa4e2cb2261b` |
| `scenario-display.js` | O | 39 | `48ad6076a3ad1a38aac720b3184402e6316b8837f70854dfe35195e9bb8fe1ec` |
| `scenario-editor.js` | O | 57 | `dbb05aff777d07f94f9dfbc4f3342d1a293739baf69c858c372be13f2f765bf2` |
| `scenario-presets.js` | O | 12 | `c280d12ba6ea480a20907eec5b24d11a6867ca36a56599e51fa3b5931b039083` |
| `scenario-quick-menu.js` | O | 35 | `96c50cba0893edca3423210bf37246af23d7809a614b89f2ac9d070fb15ccb88` |
| `share-art.js` | G | 20 | `013f1779a450a0e23abf3f4e1d83f92ad2397a94767b731c1759192956b389c5` |
| `share-design.js` | X | 62 | `3af7b5bd4c6efcb361adf95fb53bc0640020579c83475a01f1b54b31bfd006a8` |
| `share-fit-extension.js` | X | 35 | `0b991cd7706eb5f6067fd93331f782a935ed49dde0ee05032568e8dcf309c031` |
| `share-image.js` | X | 98 | `40b06d15ec3f6e7b8ea9f2d0ffce779c5c26f773536ba6c8003b1b9f874aa680` |
| `share-qr.js` | X | 25 | `b535861e3b5a7005a300152c539733a27a75735375bb5c09086d99359ac2c9fd` |
| `ship-info.js` | O | 17 | `5726826cf1072e8b087eeb2be844c5023a54d65ee855e1572b3067d51f24d385` |
| `site-config.js` | U | 2 | `290793aac63508e6a392a9bd7676c8808a33be95f36f132e860504766a1dbeb5` |
| `skill-hover.js` | C | 34 | `f04b38be65aeebfd1016e102a8b024ec24d618259580749dfd6348e9218604bf` |
| `skill-points.js` | C | 34 | `1f477fc9d13d1cb3ad8af4023abc2c2b1657dc480e4ec972d3dfc1d57163dcf8` |
| `slot-metrics.js` | F | 25 | `dfbfc46c384e58dbb11ee10d1361d0e5187816652c9e960110e6f844f8701b79` |
| `slot-transfer.js` | F | 14 | `806e7bf66a9d437df14997eda7be96d1b47371c45d9f12887739e0780179546e` |
| `stats-view.js` | F | 23 | `99a42d77610501379064756299f90adaa84aa5a5f064f65ed18875ed6046b4d6` |
| `stats.js` | F | 13 | `679f3c0a3ae3f21a85447a014686bcfec44d7a1d39ed7807092691c1cf462e51` |
| `tactical-mode.js` | O | 42 | `bb8c6278f87e042e648b70c5eb582a775c62f70cc359e178e96274f5fd6ece35` |
| `target-map-controls.js` | O | 54 | `633d49408e76636118560f9cbed9ea1767398727d3e96bc31b016c4e8d1d03ac` |
| `target-plane.js` | O | 66 | `e57e19d57d3d693c0f607e532685514ed6fa31fe693e0520b2f454fc1b5aeb87` |
| `text-import.js` | X | 29 | `15fa95f9e2dd5409a518d0ae138ccf60df71e7fb9565729d506e6d984854d479` |
| `valuation-view.js` | F | 24 | `7f20b2226dfd921e8ca8b15e4e8b3845977e3ea4b3c4bd7a6c10c6de1a2849b3` |
| `workspace-resize.js` | O | 34 | `6034d2808c63e250a04c34785c0d246ca147ccdd9a6090323216e002367a9a06` |

## Cited supporting public source

These **81 files** cover HTML entry points, backend/desktop/agent contracts, standalone visual controls and public website code. They are the supporting files cited by the chapters plus the old sandbox host boundary; this is not a claim to audit every engine/build script. QA tools, dependencies, generated deployment assets and internal rule implementations have no additional UI flow inferred solely from filenames.

| Old source | Lines | SHA-256 |
| --- | --- | --- |
| `abyssal_instances.py` | 52 | `064cb282660309684bb332f2ba6469135e088b1b9d272c5b48c680876474cc40` |
| `agent_api.py` | 350 | `42984544953bc18a59d03ef186b2df02ae13772a7f6b29cf600ac0d0672260cb` |
| `agent_attributes.py` | 58 | `b67eec600e9a9ccee1606c47e87b3814572b07141e1a2c7388bdd08bef6e89c4` |
| `agent_battle.py` | 126 | `dcd162c140dd0bf88894e5efb4883b1715c7535fadcc7b897ef1cb2741a77065` |
| `agent_contract.py` | 138 | `1609e461257a74d0a65d4d164b6954543e45d4d966cbf62329eee285243f68a6` |
| `agent_mcp.py` | 305 | `bb8aa3e4d51293475a486afc811822b230c0cf3126cdbd67a847bf68be96b90d` |
| `agent_outputs.py` | 74 | `3eb24f3e516c6a3b48e0f17119d37b4826a56e8a7032c1a9bf152d5e7d9cf7ca` |
| `agent_research.py` | 90 | `04ce96900e5017163c11b37266b06a24392f1df846a27c3054ccd60b4afb9633` |
| `agent_search.py` | 41 | `990217cb5d253e2a6cb6f5b207e232162226539425b3ed517b01ed898a33b136` |
| `analysis_status.py` | 23 | `b1116dfad495b5a83da054c9af4e6a8047e45be7bdd7324d02da02174a4d6e44` |
| `desktop/agent_entry.py` | 17 | `80919f8347aa5ee569effd1aded890b6e5408a4a1ed2e66d3f86ab8710765698` |
| `desktop/download-runtime.cjs` | 25 | `c846c96ff92769503bd1ac610be66c9d8b9bceeddfc1f76a413de4933232e330` |
| `desktop/main.cjs` | 40 | `313f151ba69485cf7cfe22c9ec31ee7250779e1e2877c903d745beea078e55c9` |
| `desktop/preload.cjs` | 10 | `2dcffab89513415e8c046ccc2b219e8893eea9d5ac6ae69faac2e6f740f0cad0` |
| `desktop/update-controller.cjs` | 43 | `df41fef4d046006bedb83d2f12a537df2f6d32f703621bffeaa2f5e6f0cd3103` |
| `desktop/update-runtime.cjs` | 35 | `6c1068404e94551b0f3f18945d64c690c41769074bc8934cb3937a9ed605a84c` |
| `desktop/update-security.cjs` | 26 | `dfe7992a627f5b1a30b36c13fa2e32f10d955c1347c5cf0f145e9ea2a23a5f27` |
| `eft_export.py` | 43 | `e83a516ee6f78a6351cf82222ebd913de683d7c6aecd0a347f2544366b330e65` |
| `eft_import.py` | 97 | `bc964bf8aa2e5ad9900e5c47c85b9266a09df8bafc67ffd3e53fcc8163b2e585` |
| `eve_sso.py` | 66 | `93b8e9b22f1cd7e06d440ec269b5f50b59541c4a9a75ba35552eb80b872c61df` |
| `experiments/field-effects/disruption-viewer.mjs` | 14 | `26c1786e1f2e1fa9089b31019d87cfcbc56f2829e1ae3c8a9e702044cbd7e149` |
| `experiments/field-effects/doomsday-material-lab.mjs` | 34 | `519fb68e2719b30601b1df9eafea9d007f9b7f1863fc8aadfea6c0ce3833f6ab` |
| `experiments/field-effects/doomsday-player.html` | 14 | `afe1e5de5d6b50b3cb643a3805bdaf6858bf38e0dbe03dae0182b71d0bdf1b82` |
| `experiments/field-effects/doomsday-scene-lab.html` | 4 | `6e59c4b541242b1692143958ed50f6536be730ae8249c20f28d168fdadeae963` |
| `experiments/field-effects/doomsday-scene-lab.mjs` | 66 | `acef579d155b7f2fb52e38a7f3ed953f91c449845625f9e0e8183831f0cba740` |
| `experiments/field-effects/field-library.mjs` | 73 | `3901e5dd4179ef5e755a324e25be70b48f9f64eda19f3a76e7889bb1ada264f3` |
| `experiments/field-effects/index.html` | 4 | `968029c5f811b3b19d9b728f4aa37f4c1836a7c62fcd7c38d89397530b9a0c80` |
| `experiments/field-effects/layered-viewer.mjs` | 15 | `f838acde4fe207c412185139db67389caae3f0e2556cf875e4eda715a029e93f` |
| `experiments/field-effects/layered.html` | 3 | `3f4edd8cd5e029e6c2fb96b2d3d9241258d0f401975e88a9a28a9e73e21e500c` |
| `experiments/field-effects/library-viewer.mjs` | 13 | `75aa1068a8f9f99404a14f051fbf9c9af969154768e18f4ec0a504ec631dcbdd` |
| `experiments/field-effects/library.html` | 3 | `960b8f24ff57a082d2481516020449838aef4090b73d891c5c7f13d155962c0d` |
| `experiments/field-effects/README.md` | 216 | `4a01059226940cfbe96bdff9c184bdd8562ca300f0f0d955ea2c648ddaa8cfa4` |
| `experiments/field-effects/shield-viewer.mjs` | 28 | `497e6980da69c4f37b72e4b677cfca34ad48b8084d6dc60e3368829f3337e11d` |
| `experiments/field-effects/viewer.mjs` | 13 | `f85dec4521549df60172b9d94f005f4ab44664482bd906d3022b93341cb73e52` |
| `experiments/field-effects/warp-viewer.mjs` | 15 | `b1183db6b0136c20db51890e7e6128eaab74eefca14b261a223a5542ea2c5857` |
| `experiments/missile-chain/chain.js` | 56 | `690b82f93565710458f3aae5a525ad0be465f716bf53917a2d7ba0cb822f5c1b` |
| `experiments/missile-chain/index.html` | 6 | `53d383cfc38c85a55e760ec6a29fed2a9143f007d11595f07a410b04d266b6d9` |
| `experiments/sandbox-host/Program.cs` | 88 | `6f5863e37000ea0f516eee235b4598491f92c03727dfd64d1b3ceeb33e6795a1` |
| `experiments/sandbox3d/art-gallery.js` | 86 | `1961b304285b2509c86cff876dc4bbf639531466b45bb474b2f08751d760922a` |
| `experiments/sandbox3d/command-editor.js` | 44 | `345ac69a669842e5ec8551bcbf2e2a2ddbeb1cafd0c022cebd36eba051aac5f0` |
| `experiments/sandbox3d/command-result.js` | 11 | `d370d7413f06806bc107e6e03fdb16c04f37bd57478bad81c5dcec0d73ea6ede` |
| `experiments/sandbox3d/entry.js` | 3 | `29ba080ecc49cb402d3495850578556dd3bc073b28b4bc518fa2f1281ec984ff` |
| `experiments/sandbox3d/hud-tools.js` | 17 | `f7b836c3f2dcbf202ba754b3927729905d5179011c700d5f9b08bb57bb3c7e3c` |
| `experiments/sandbox3d/live-workbench.js` | 118 | `5cf0b22c6b38bbda12fd51c5da08ef9d4c08987c61594b47b0d0409504f4b5a7` |
| `experiments/sandbox3d/main.js` | 284 | `663158d216c8c14a8e24168326adc389e387973139f9b5040cfabeebbe04b832` |
| `experiments/sandbox3d/panel-sizing.js` | 75 | `12919931aa332abfab3018ec336093cafe3d5b661ac738a6b08d4f6269e54433` |
| `experiments/sandbox3d/recording.js` | 59 | `fc60175ae433113595d28ece58867060b3339c8bf0ece81be2c9e5798fa12caa` |
| `experiments/sandbox3d/scene-library.js` | 43 | `ea5b8c96b9ac1a4d372be62ca80e515206bfe4261ff539c796d60a01c7fd90ad` |
| `experiments/sandbox3d/scene-model.js` | 61 | `82ae5211f412dcc4192370a91c4c596244e15bdc68713f782f0bf7f53ce9ca58` |
| `experiments/sandbox3d/studio.js` | 283 | `c3f2c3d0d5fe437ec11de9bec0c3c927b59611d2d0862fa3bf21328e87e25985` |
| `experiments/ship-assembly/drone-viewer.js` | 52 | `370a37a11f2be963a0c12ae5c868fecf6c9d01a8f6592e33108682fbbc01aa3f` |
| `experiments/ship-assembly/drones.html` | 10 | `5230160e5084c1236aa99ddcfa5ec63b64a414208699f3b6f6237104708a1a05` |
| `experiments/ship-assembly/index.html` | 15 | `0be8e56d1d2a05c47435c299602c392e736d6a5402ca64b12bc8fadecf87bb35` |
| `experiments/ship-assembly/operations-viewer.js` | 64 | `46d80ad688dd1255d74723426cc5c6d697287ecde0506d9e68a573c74d1ac571` |
| `experiments/ship-assembly/operations.html` | 15 | `c9b20a3819d1d52657c28ae6a102d2d540e7e4ade1c0c85aa9649f942b902ef6` |
| `experiments/ship-assembly/viewer.js` | 83 | `57f4c191c2f46d37e265c337b9b63dc5a4f3912bf2b1707b0786a5c728053087` |
| `fit_package.py` | 85 | `ae610083af5565c1f6d7a97ac2e54c843561ca686640c5133b592be606309cfc` |
| `fitlab.py` | 96 | `703f1c7a5993a6a68f6af0a329a9768c79e83a7ca8abc5b1cc0ba1733d671625` |
| `index.html` | 7 | `c70fd302802788fcdf9700a1a30138efdc01dcb78c200e9070fb3f073289c453` |
| `loadout_plans.py` | 93 | `7334f63098a81f428b7ea63ebe42477616bd9a6733f228cb294fa81fde468d97` |
| `market_prices.py` | 53 | `094fda8089a332c5fac3f24b41c71269fc25aca09ded0120a97a60a11a1582de` |
| `nengine_catalog.py` | 125 | `fd4a1689f3556e1ca3ff375432a80132fc63ff22b8b1a7047e94e4485c5f2692` |
| `nengine_loadout_catalog.py` | 51 | `b1c48d02c0f0998c42a1c91ebad976fd0ca94ca5222239499339ad1a8894d165` |
| `nengine_mutations.py` | 90 | `6424c6f4bcfd89280fd9020d9d20ba30a82bc5be8a1be7bb0fe28aadcd668d98` |
| `nengine_persistence.py` | 73 | `d33987287671797c5bce1ab9e6fd5e148889c027abef485fb16984ccaebf7b6f` |
| `nengine_sessions.py` | 42 | `76c128b2fac10669a13b216a01103845c7efc5a3b2b77294f4b7fba0610e1cd3` |
| `nengine_valuation.py` | 23 | `8f8514dff6ac07ecb20e6b80adf9c5048d7d5e3542abe519b740403830e9bce3` |
| `nengine_workbench.py` | 58 | `9834732716159dc7a72a5db2a44cce3b59dd947a956155d1ba159ee738722688` |
| `plan_share.py` | 43 | `e0928903046bc53dd50870400a34a582d1f63a9afa231463f235c7bf730e1ce2` |
| `README.md` | 102 | `4980617da86dfea9bfe9f6a4e5b1e3c011589ebca709e68c32af9deb881dd4a1` |
| `sandbox_runtime.py` | 101 | `2aaf74347dd27fde27039f166ce8607704e259ef10299deb2dcbe14488574d09` |
| `sandbox_scenes.py` | 174 | `d0a22a9155a7dca4456f098d6c66ff2366dd30a81ac75daf055b39f27c67a02a` |
| `sandbox-preview.html` | 6 | `f9fdb022142ff38b1f77627994b23b84c41b6e2fcaaaf6d674a8ebc5c7fa9c07` |
| `server.py` | 488 | `cdce55dd8fd17545112399fb86e3aaa3cea888ffd092f3908ada6af84d9d71fc` |
| `share-design.html` | 1 | `526cf4b9b333a64bbd7a00e72035311a217c315ca0c604dfcd05e2483b9903c5` |
| `storage_location.py` | 47 | `255d88c830663d0287044aa5bf8cdb36aa16c9606c69db0ce26db3d0a376659c` |
| `website-design/site.js` | 42 | `b151364b5bda079d8e0bfe6a53f00c85ea617a7004c682266466c970d3be060a` |
| `website/download.js` | 32 | `cc2f3aff08205dc1ce968505d62562713b52878e3336eca0c4cddab5707859f2` |
| `website/language.js` | 42 | `b2be7984909532530ac0631f8377b8ef0207a0f374a339310a78a7c1ead0859a` |
| `website/site.js` | 42 | `b151364b5bda079d8e0bfe6a53f00c85ea617a7004c682266466c970d3be060a` |
| `workspace_view.py` | 93 | `8c67e564e89f5c35807542050cfb9536f27b1f3414bd01dcff9478685a6424f9` |

## Trace boundaries

Source-only research can enumerate the facade registries and UI controls, but cannot certify the dynamically loaded native tool/action registry, actual catalog contents, generated sandbox parity or released build availability. NewFitlab target contracts were not accessed under the coordinator's assigned access restriction; their mappings remain explicit unverified gaps with no owner. Old private state/accounts/tokens/saves were not inputs. Local build/visual/Host/runtime checks were not run, as the task requires documentation only; the repository's automatic hosted CI is reported separately in the PR.
