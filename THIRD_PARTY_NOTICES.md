# Third-Party Notices & Asset Attribution

## Original First-Party Assets

The visual assets shipped in `media/` (`media/icon.png`, `media/lyai-icons.woff`, and `media/preview.png`) are original works created by **LyAi Labs** for this extension and are licensed under the repository's MIT License.

---

## Third-Party Runtime Helpers

This extension bundles its own TypeScript source using **esbuild**, which embeds minimal runtime helper functions (`__create`, `__defProp`, `__getOwnPropDesc`, `__getOwnPropNames`, `__copyProps`, `__export`, `__toESM`, `__toCommonJS`) into `dist/extension.js`.

### esbuild

- **Source**: https://github.com/evanw/esbuild (v0.28.2)
- **License**: MIT License

```text
MIT License

Copyright (c) 2020 Evan Wallace

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
