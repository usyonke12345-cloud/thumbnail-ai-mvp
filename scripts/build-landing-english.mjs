// Build the static English page from the Japanese layout and reviewed copy.
import {readFile,writeFile} from 'node:fs/promises';
const sourcePath=new URL('../frontend/index.html',import.meta.url);
const targetPath=new URL('../frontend/index.en.html',import.meta.url);
const source=await readFile(sourcePath,'utf8');
const copy=[
 ['写真と動画タイトルから、YouTubeのサムネイルをつくるAIエディター。写真は最大4枚。1枚か3案を選び、完成画像はPNGで保存。','Make a YouTube thumbnail from your photos and video title. Use up to four photos, generate one or three options, and download a PNG.'],
 ['サムネ工房｜動画の顔を、つくる。','サムネ工房 | Make your next thumbnail'],
 ['本文へ移動','Skip to content'],
 ['サムネ工房 ホーム','サムネ工房 home'],
 ['メインナビゲーション','Main navigation'],
 ['表示言語','Page language'],
 ['作例','Examples'],
 ['使い方','How it works'],
 ['料金','Pricing'],
 ['アカウント','Account'],
 ['制作をはじめる','Start creating'],
 ['YouTubeサムネイル制作','YouTube thumbnail studio'],
 ['動画の顔を、<br><span>つくる。</span>','Make your video<br><span>stand out.</span>'],
 ['写真と動画の内容を伝えるだけ。<br>構図も、見出しも。あとはAIにおまかせ。','Bring your photos and video idea. AI helps create the layout and headline.'],
 ['作例を見比べる','Compare designs'],
 ['写真4枚まで','Up to 4 photos'],
 ['1枚または3案','1 or 3 options'],
 ['PNG保存','PNG download'],
 ['海沿いの崖を背に、遠くを見つめる旅の撮影者','A travel filmmaker looking out across ocean cliffs'],
 ['海沿いを、<br><em>ただ走る。</em>','The long way<br><em>by the sea.</em>'],
 ['紹介用のデザイン作例','Illustrative design'],
 ['同じ写真、<br>違う見せ方。','Same photo.<br>Different looks.'],
 ['元の写真と3つの仕上がりを切り替えて、<br class="desktop-break">動画に合う雰囲気を探せます。','Switch between the source photo and three designs to find a look for your video.'],
 ['デザイン作例の切り替え','Choose a design example'],
 ['写真を生かす','Photo first'],
 ['景色や人物の自然な空気を残す','Keep the scene and its mood'],
 ['余白を生かす','Editorial'],
 ['誌面のように落ち着いた印象に','Use space and quiet typography'],
 ['見どころを強調','Bold headline'],
 ['伝えたい言葉を大きく見せる','Give the key words more weight'],
 ['この雰囲気で始める','Start with this look'],
 ['海と崖、人物の表情を広く見せた作例','A design showing the sea, cliffs, and the filmmaker’s expression'],
 ['次の休みは、<br>海へ。','A day off<br>by the sea.'],
 ['海岸線の<br>午後。','An afternoon<br>on the coast.'],
 ['左に余白と見出しを置いた誌面風の作例','An editorial design with whitespace and a headline on the left'],
 ['人物に寄り、明るい色で見出しを強調した作例','A closer crop with a brightly highlighted headline'],
 ['文字を載せる前の写真素材','The source photo before text was added'],
 ['AI作成の写真素材に文字を載せた紹介例です。','Illustrative design with text added to an AI-created photo.'],
 ['素材写真を見る','View source photo'],
 ['写真から、<br>完成まで。','From a photo<br>to a thumbnail.'],
 ['先に素材と雰囲気を決めておくと、<br class="desktop-break">最初の1枚から意図が伝わります。','Start with the moments and mood you want the thumbnail to convey.'],
 ['写真を選ぶ','Choose your photos'],
 ['まずは主役の写真を1枚。別の場面や小物も、最大4枚まで組み合わせられます。','Start with your main photo. Add other scenes or details to use up to four photos in all.'],
 ['雰囲気を伝える','Describe the look'],
 ['タイトルと仕上がりのイメージを入力。見出しや強調したい言葉も指定できます。','Enter a title and describe the look. You can also specify a headline and the words to highlight.'],
 ['見比べて保存する','Compare and save'],
 ['1枚か3案を選んで生成。文字や写真を確認し、気に入った案をPNGで保存します。','Generate one image or three options. Check the text and photos, then download your favorite PNG.'],
 ['必要な枚数を、<br>必要なときに。','Create when<br>you need to.'],
 ['10枚分の生成枠を都度購入できるプランを準備中です。価格と購入条件は、販売開始前に案内します。','We’re preparing a prepaid pack of 10 generations. We’ll share pricing and terms before sales open.'],
 ['10枚分の生成枠','10 thumbnail generations'],
 ['1枚生成','Single image'],
 ['3案生成','Three options'],
 ['1枚分','1 credit'],
 ['3枚分','3 credits'],
 ['価格は公開時にご案内','Pricing announced at launch'],
 ['アカウントを見る','View account'],
 ['よくある質問','Frequently asked questions'],
 ['日本語の文字や見出しも作れますか？','Can it generate Japanese headlines?'],
 ['はい。動画タイトルや内容から日本語の見出しを提案します。見出しを手入力することもできます。生成後は誤字や文字切れをご確認ください。','Yes. AI can suggest a Japanese headline, or you can enter your own. Check the image for typos and clipped text before saving. The editor is currently in Japanese.'],
 ['3案では、何が変わりますか？','What changes between the three options?'],
 ['同じ素材とイメージを使い、写真重視、誌面風、見どころ重視の3方向で生成します。構図や字体、色の差は写真と指定内容によって変わります。','The same brief and photos guide three options: photo-first, editorial, and headline-led. The differences in layout, type, and color depend on your inputs.'],
 ['写真は、どこへ送られますか？','Where are my photos sent?'],
 ['生成を確定すると、写真や動画の情報がサムネ工房のAPIを通じて外部の画像生成サービスへ送られます。','When you confirm a generation request, the Samune Kobo API sends your photos and video information to an external image generation service.'],
 ['href="/privacy">データの取り扱い','href="/en/privacy">Data handling'],
 ['掲載の作例は、サービスで生成した画像ですか？','How were these examples made?'],
 ['作例は、AIで作った写真素材に文字を載せたデザイン見本です。実際の仕上がりは、写真と指定内容に応じて変わります。','These previews show text and layouts built on an AI-created photo. Finished thumbnails depend on your own photos and choices.'],
 ['サイト情報','Site information'],
 ['href="/help">ヘルプ','href="/en/help">Help'],
 ['href="/help#contact">お問い合わせ','href="/en/help#contact">Contact']
];
for(const [ja]of copy)if(!source.includes(ja))throw new Error('Translation source changed: '+ja);
let english=source.replace('<html lang="ja">','<html lang="en">');
for(const [ja,en]of [...copy].sort((a,b)=>b[0].length-a[0].length))english=english.replaceAll(ja,en);
english=english.replace('href="/?lang=ja" lang="ja" hreflang="ja" aria-current="page"','href="/?lang=ja" lang="ja" hreflang="ja"').replace('href="/en" lang="en" hreflang="en"','href="/en" lang="en" hreflang="en" aria-current="page"');
english=english.replaceAll('class="brand" href="/"','class="brand" href="/en"');
const untranslated=english.replaceAll('サムネ工房','').replaceAll('日本語','');
if(/[\u3040-\u30ff\u3400-\u9fff]/u.test(untranslated))throw new Error('Untranslated Japanese remains in the English page.');
if(process.argv.includes('--check')){
 if(await readFile(targetPath,'utf8')!==english)throw new Error('English page is out of date. Run node scripts/build-landing-english.mjs');
 console.log('English page matches the Japanese source and translated copy.');
}else{
 await writeFile(targetPath,english);
 console.log('Created the static English landing page.');
}
