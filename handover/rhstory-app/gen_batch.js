// 批量生成参考库人物（跳过已存在的同名）
const library = require('./lib/library.js');

const ROSTER = [
  ['男主-霸总西装（欧美通用）', 'Handsome Western CEO male lead, around 30 years old, sharp black tailored suit, confident expression, short dark hair, cinematic realistic style, character portrait, upper body, 3:4'],
  ['男主-休闲青年（欧美通用）', 'Young Western male lead, around 24 years old, casual hoodie, friendly smile, light brown hair, cinematic realistic style, character portrait, upper body, 3:4'],
  ['男主-古装侠客（欧美化）', 'Western male hero in ancient fantasy costume, around 27 years old, long dark hair tied back, leather armor, heroic expression, cinematic fantasy style, character portrait, upper body, 3:4'],
  ['男主-反派精英（欧美通用）', 'Western male villain, around 35 years old, slicked back hair, expensive grey suit, cold cunning smile, cinematic realistic style, character portrait, upper body, 3:4'],
  ['男主-中年大叔（欧美通用）', 'Middle-aged Western man, around 48 years old, salt and pepper hair, stubble, casual jacket, kind tired eyes, cinematic realistic style, character portrait, upper body, 3:4'],
  ['男主-学生少年（欧美通用）', 'Teenage Western boy, around 17 years old, school uniform, backpack, cheerful, short blond hair, cinematic realistic style, character portrait, upper body, 3:4'],
  ['男主-医生白袍（欧美通用）', 'Western male doctor, around 32 years old, white coat, stethoscope, glasses, calm professional expression, cinematic realistic style, character portrait, upper body, 3:4'],
  ['女主-清纯学生（欧美通用）', 'Young Western female lead, around 21 years old, long wavy brown hair, white blouse, innocent sweet smile, cinematic realistic style, character portrait, upper body, 3:4'],
  ['女主-御姐职场（欧美通用）', 'Western female boss, around 28 years old, elegant black blazer, red lipstick, confident smirk, blonde hair updo, cinematic realistic style, character portrait, upper body, 3:4'],
  ['女主-古装仙侠（欧美化）', 'Western female fantasy heroine, around 24 years old, flowing silver gown, long platinum hair, ethereal beauty, cinematic fantasy style, character portrait, upper body, 3:4'],
  ['女主-反派毒妇（欧美通用）', 'Western female villain, around 32 years old, dark red dress, dramatic makeup, sly dangerous smile, black wavy hair, cinematic realistic style, character portrait, upper body, 3:4'],
  ['女主-温柔护士（欧美通用）', 'Western female nurse, around 26 years old, nurse uniform, warm gentle smile, auburn hair in ponytail, cinematic realistic style, character portrait, upper body, 3:4'],
  ['女主-千金大小姐（欧美通用）', 'Western rich young lady, around 22 years old, designer pink outfit, diamond earrings, proud pouty expression, curly blonde hair, cinematic realistic style, character portrait, upper body, 3:4'],
  ['女配-慈祥母亲（欧美通用）', 'Kind Western mother, around 50 years old, grey hair, cozy cardigan, warm loving smile, cinematic realistic style, character portrait, upper body, 3:4'],
  ['男配-搞笑胖子（欧美通用）', 'Funny chubby Western sidekick, around 26 years old, colorful t-shirt, wide grin, messy curly hair, cinematic realistic style, character portrait, upper body, 3:4'],
  ['男配-冷酷保镖（欧美通用）', 'Western bodyguard, around 38 years old, black suit and earpiece, muscular, stern face, buzz cut, cinematic realistic style, character portrait, upper body, 3:4'],
  ['男主-健身教练（欧美通用）', 'Western male fitness coach, around 29 years old, athletic tank top, muscular arms, towel around neck, confident smile, cinematic realistic style, character portrait, upper body, 3:4'],
  ['女主-咖啡店店员（欧美通用）', 'Western cafe barista girl, around 23 years old, apron, freckles, ginger hair in messy bun, friendly smile, cinematic realistic style, character portrait, upper body, 3:4'],
  ['男主-黑帮大哥（欧美通用）', 'Western mafia boss, around 42 years old, pinstripe suit, gold ring, scar on eyebrow, intimidating presence, cinematic realistic style, character portrait, upper body, 3:4'],
  ['女主-时尚模特（欧美通用）', 'Western fashion model, around 24 years old, trendy streetwear, long straight black hair, striking makeup, cinematic realistic style, character portrait, upper body, 3:4'],
  ['男主-程序员宅男（欧美通用）', 'Western nerdy programmer, around 27 years old, glasses, plaid shirt, messy hair, awkward smile, cinematic realistic style, character portrait, upper body, 3:4'],
  ['女主-神秘女子（欧美通用）', 'Mysterious Western woman, around 30 years old, long dark coat, raven black hair covering one eye, enigmatic gaze, cinematic noir style, character portrait, upper body, 3:4'],
];

(async () => {
  const start = Number(process.argv[2] || 0);
  const count = Number(process.argv[3] || 8);
  let done = 0;
  for (let i = start; i < ROSTER.length && done < count; i++) {
    const [name, prompt] = ROSTER[i];
    try {
      const entry = await library.generateCast(name, prompt);
      console.log(`[${i + 1}/${ROSTER.length}] OK ${name} -> ${(entry.url || entry.fileId || '').slice(0, 60)}`);
      done++;
    } catch (e) {
      console.log(`[${i + 1}/${ROSTER.length}] FAIL ${name}: ${e.message.slice(0, 120)}`);
    }
  }
  const lib = library.list();
  console.log(`库中人物总数: ${lib.cast.length}`);
})();
