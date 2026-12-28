<h1 align="center">Paper Annotation SHO for Zotero</h1>

<p align="center">See where you stopped reading, who led each study, what they measured, and how your papers cite each other.</p>

<p align="center">
<a href="https://github.com/sehyunphy/Zotero-paper-annotation-SHO/releases/latest/download/Zotero-paper-annotation-SHO.xpi"><img alt="Download the latest .xpi" src="https://img.shields.io/badge/Download-latest%20.xpi-2f6fde?style=for-the-badge"></a>
<img alt="Zotero 7 to 10" src="https://img.shields.io/badge/Zotero-7%20to%2010-B82C37?style=for-the-badge">
</p>

![Paper map: circles sized by citations, arrows where one paper cites another](docs/map.svg)

## What it adds

**Columns in the item list.** Turn them on from the column picker (right-click any column header).

| Column | What it shows | Edit it |
| --- | --- | --- |
| **Reading** | A page-by-page scale with `🔖 7/12` for your bookmark, or `Last 5/12` | Bookmark button in the PDF toolbar. Double-click the cell to open the PDF at the bookmark |
| **GS cites** | Google Scholar citation count, looked up when you add a paper. Grey italic numbers are from OpenAlex while Scholar is pending | Double-click to open the "Cited by" list |
| **Cites/yr** | Citations per year since publication | — |
| **PI** | Principal investigator, e.g. `Lanzara (UC Berkeley)`. Italic means a guess from the corresponding author | Click the cell of a selected row |
| **Materials** | e.g. `Bi2212-OP94`, `Y-Bi2212-UD80`, `CsV3Sb5`, `LuNb6Sn6`. Italic means found for free in the title, abstract or folder names, before the AI runs | Click the cell of a selected row |
| **Techniques** | e.g. `Tr-ARPES`, `MeV-UED`, `Raman`, `STM`, `STS`, `XPS`, `XPP`, `EDX`. Italic as above | Click the cell of a selected row |
| **IF\*** | Journal 2-year mean citedness from OpenAlex, an open stand-in for the impact factor | Enter the official impact factor |
| **AI rating** | Importance from 1 to 10, judged for the field and for your research focus | Enter your own rating |
| **Score** | A 0–100 composite of the four measures above (see below) | — |

**A paper map under the item list.** Each circle is a paper in the current collection, sized by citations and labelled with first author, journal and year. An arrow means one paper cites the other. Papers with no links to the rest sit in a column on the left.

- *Network* or *Timeline* layout (timeline places papers by year).
- Color by score, AI rating, technique, folder or year. Size by citations or score. *Folder* colors papers by the subfolder they come from; turn on **View → Show Items from Subcollections** and pick a parent folder to see several at once.
- *Shared materials* draws dashed lines between papers on the same compound.
- Hover to highlight a paper's links. Click to select it in Zotero, double-click to open its PDF, drag to rearrange, scroll to zoom, double-click empty space to fit.
- The sidebar shows the selected paper's reading progress, all measures, and editable PI, materials and techniques.

Use the **Map** button in the items toolbar or **Tools → Paper map (SHO)** to show or hide it. Drag its top edge to resize.

## Get started

1. [Download the XPI](https://github.com/sehyunphy/Zotero-paper-annotation-SHO/releases/latest/download/Zotero-paper-annotation-SHO.xpi).
2. In Zotero, open **Tools → Plugins → gear icon → Install Plugin From File…** and choose the file.
3. Open **Tools → SHO annotation settings…**, choose an AI provider and paste an API key. Click **Test AI connection**.
4. Add the new columns from the column picker.
5. For papers already in your library, select them and choose **Update citation counts (SHO)** and **Analyze with AI (SHO)** from the right-click menu.

New papers are handled automatically: OpenAlex and Google Scholar right away, the AI once the PDF text is available (up to 5 papers at a time, so a large import doesn't spend your API credits by surprise).

This plugin is separate from [Paper Reader SHO](https://github.com/sehyunphy/Zotero-paper-reader-SHO). You can install both.

## Editing and AI suggestions

Your edits always win. The AI's values are stored separately, so running the AI again never overwrites what you typed, and **Use automatic value** in the editor brings the AI value back.

The AI follows your spelling. Names in **Technique names** and **Material names** (Settings) are offered as suggestions and passed to the AI, and anything new you type in the editor is added to those lists. Material names follow `formula-doping+Tc`: `OP` optimally doped, `UD` underdoped, `OD` overdoped, then Tc in kelvin.

AI providers: Anthropic Claude (default model `claude-sonnet-5-6`), OpenAI, Google Gemini, or any OpenAI-compatible server such as a local Ollama. Each analysis is one request with the title, authors, abstract and up to about 14,000 characters of the paper's text.

## How the measures work

**Score** combines citation velocity (30%), total citations (20%), journal IF\* (20%) and AI rating (30%), each scaled logarithmically to 0–1. Missing parts are left out and the rest re-weighted, so a paper without an AI rating still gets a score. Hover the Score cell for the breakdown.

**IF\*** is OpenAlex's 2-year mean citedness for the journal. It is computed the same way as the impact factor but from OpenAlex's citation data, so the numbers differ somewhat from Clarivate's. Enter the official value in the IF\* editor if you need it.

**Citation lines** come from OpenAlex reference lists. A paper OpenAlex can't find (often one without a DOI) shows in the map but has no lines.

**Reading progress** counts a page as read after you stay on it for 4 seconds, so scrolling past pages doesn't fill the scale.

## Google Scholar

Google Scholar has no public API. The plugin asks for one paper at a time with a pause between requests (8 seconds by default, adjustable in Settings), and only when you add a paper or ask for an update. If Scholar asks for a CAPTCHA, lookups pause and the map's status bar shows **Solve CAPTCHA** and **Resume**. OpenAlex counts fill in meanwhile.

## Where your data goes

- **Annotations** live in `sho-annotation.json` in your Zotero data directory. Your items and PDFs are not changed. The file isn't synced between computers; copy it to move your annotations.
- **API keys** are stored in Zotero's password manager, not in the data file.
- **Requests** go to Google Scholar and OpenAlex (title, first author, DOI) and to the AI provider you choose (the paper text described above).

## Compatibility and testing

Built for Zotero 7 to 10 with the bootstrap plugin API. The automated tests run the plugin against a simulated Zotero window: 11 unit tests for parsing, matching, scoring and layout, and 35 integration checks covering columns, editing, reading progress, the PDF toolbar, the map, Google Scholar CAPTCHA handling, AI analysis and clean shutdown. The interface was also rendered in Chromium in light and dark mode.

It has not yet been run in a live Zotero installation, so please [report anything that breaks](https://github.com/sehyunphy/Zotero-paper-annotation-SHO/issues/new). The reading tracker and PDF toolbar button use Zotero reader internals that may change between versions.

## Build and test

```sh
npm install        # jsdom, for the integration test only
npm test
python3 build.py   # writes dist/Zotero-paper-annotation-SHO-<version>.xpi
```

Pushing to `main` runs the tests, builds the XPI, and publishes a GitHub release when `manifest.json` has a new version. Bump the version in both `manifest.json` and `updates.json` to release an update; Zotero checks `updates.json` automatically.

## 한국어 요약

설치: Releases에서 `.xpi`를 받아 **Tools → Plugins → 톱니바퀴 → Install Plugin From File…** 로 설치합니다. **Tools → SHO annotation settings…** 에서 AI 제공자와 API 키를 넣고, 열 머리글을 우클릭해 새 컬럼을 켜세요.

- **Reading**: PDF 툴바의 북마크 버튼으로 위치를 표시하면 `🔖 7/12` 와 페이지 눈금으로 보입니다. 셀을 더블클릭하면 그 페이지에서 열립니다.
- **GS cites**: 논문을 추가하면 Google Scholar 인용 수를 자동으로 가져옵니다. CAPTCHA가 뜨면 지도 상단의 **Solve CAPTCHA → Resume** 을 누르세요.
- **PI / Materials / Techniques**: AI가 채우고, 선택된 행의 셀을 클릭하면 직접 고칠 수 있습니다. 직접 고친 값은 AI를 다시 돌려도 바뀌지 않습니다.
- **IF\* / AI rating / Score**: IF\*는 OpenAlex 2년 평균 피인용수(공식 IF의 대체값)이고, Score는 인용 속도·총 인용·IF\*·AI 평가의 종합 점수입니다.
- **Paper map**: 창 하단에서 원 크기는 인용 수, 화살표는 인용 관계, 라벨은 제1저자·저널·연도입니다.

데이터는 Zotero 데이터 폴더의 `sho-annotation.json` 에 저장되며 컴퓨터 간 동기화되지 않습니다.
