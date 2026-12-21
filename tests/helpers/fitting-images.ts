import type { Page } from '@playwright/test'

// Packed monochrome QR modules (byte mode, L, mask 0), MSB first.
// Public share/fixtures.json EVF2 re-split halfway after its 39-byte header
// with unchanged digest, then the original binary EVF4. No encoder in the app.
const symbols = [
  'fe4f718e3fc10d1634906ebbfd7d6bb74cff0265dba36afd6aec106df17107faaaaaaafe0102618900efdae071e24eb2b290e04acecfab201825dec04b99ffbabff04189fdc4137b1feffef78753d11ea307067bf3aaa1d8f880040a2bcd573a58128b3230048520010528bd8baaaaa6c2189905cc5f22a6ebf50c1eeceb4ea1c80a676c22c8ccee8464d1aeecc1339163aabec43bc6dfd163da2b6eeddf26d1d117b6fd9abf9c14fe00640897c6ffbd157a2bb05b1022318bae001fefb5d1aa87bffeea198fea270566202736feaa6f1e0980',
  'fe4a9d8e3fc10a6626906eaa2664ebb74eaa9ab5dba2846ecaec11233df507faaaaaaafe01c1db9a00ef85fa60e218c809b2e0dbf3572ba84e2c120cc7b936011b3ccccdaa8449b87f008cd3ce9aa626a20f326e8caaa3de4a66260abaf8eeba58131ecef8c49faebaabaab0c5dffaaa601a77f1aa2f211513e62cea3f7a5ea38c29196e22bdb9570dec822d1009b3816c111aaabb4d8aa8eaaa4c8911db36f166e6a4eb876c6f04fa0042aab7c6ffbcceebaa505bfde631bba8aab5cfbdd1fffabfeeebf6eb8a2705951316fafefbdc0ee980',
  'fe2403bbb4bfc10aab48a3d06eb7f960dd6bb745aae9bda5dba7777e0f02ec11bcd19d3107faaaaaaaaafe01795c669900ef9803f176e26cce643de395e8b5312ccbb30c06dc6632a84124dd8055163ea52aa15d8855fbd67ec20d1f71722a88ae2ecabccf2eeacfdce3fcf23aa7fa90adcbb1ae459610ea23693473aae6439e27a284523602ba3e599ff3e7ea5111dc66a9143ad106b134a8ec5cfd1df2476bef52fcdabf0488df33f6e4fa3d5dfb04aac5c36a99ba5844092eff2098c4b3baaec8e28d1330024ecea87a43577226315dcac8f3bea383aa334b372221a6aae8d44a7ac944466159a91a81906098fee0d551e619ede244dff111f9806ffd1deec4ffa310acc2abd057dd458e913bafddfe2caf85d0aaaadacb2aeb7ff9aee3f105aaa18a2aeafe9100eecb9380',
]

export async function fittingImage(page: Page, index: number) {
  const encoded = await page.evaluate(hex => {
    const n = Math.floor(Math.sqrt(hex.length * 4))
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = (n + 8) * 6
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = 'black'
    for (let i = 0; i < n * n; i++) {
      if (parseInt(hex[i >> 2]!, 16) & (8 >> (i % 4))) {
        ctx.fillRect((i % n + 4) * 6, (Math.floor(i / n) + 4) * 6, 6, 6)
      }
    }
    return canvas.toDataURL().split(',')[1]!
  }, symbols[index]!)
  return { name: `part-${index}.png`, mimeType: 'image/png', buffer: Buffer.from(encoded, 'base64') }
}
