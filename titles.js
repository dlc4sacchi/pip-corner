// What Chrome and Firefox call their picture-in-picture window in each language.
// Nothing else sets the window apart. Chrome even leaves its class empty.
const TITLES = [
    'Picture-in-Picture', 'Aslaɣ n uvidyu', 'Attēls attēlā', 'Beeld-in-Beeld',
    'Bideoa beste leiho batean', 'Bild im Bild', 'Bild-i-bild', 'Bilde i bilde',
    'Billede-i-billede', 'Dealbh am broinn deilbh', 'Ecrã no ecrã', 'Gambar dalam gambar',
    'Görüntü içinde görüntü', 'Hình trong hình', 'Imachen sobre imachen', 'Imagen en imagen',
    'Imagine în imagine', 'Imagine-in-imagine', 'Imatge sobre imatge', 'Imaxe en imaxe',
    'Imaxe sobre imaxe', 'Immàgine-subra-immàgine', 'Incrustation vidéo', 'Inkrustita video',
    'Integreret billede', 'Kuva kuvassa', 'Kép a képben', 'Llun-mewn-Llun', 'Maletg-en-maletg',
    'Mmàggini-nnâ-Mmàggini', 'Mode PIP (Picture-in-Picture)', 'Mynd-í-mynd', 'Obraz v obraze',
    'Obraz w obrazie', 'Pantalla en pantalla', 'Pencere içinde pencere', 'Picha ndani ya picha',
    'Pictiúr i bPictiúr', 'Pictur-in-Pictur', 'Pilt pildis', 'PinP', 'PIP 모드', 'Prent-in-prent',
    'Sa ni\'io\' Riña sa ni\'io\'', 'Scherm-in-scherm', 'Skeudenn-ouzh-skeudenn', 'Slika u slici',
    'Slika v sliki', 'Vaizdas vaizde', 'Vatzib\'al', 'Vidèo incrustada',
    'Vídeo em janela flutuante', 'Wobraz-we-wobrazu', 'Ôbroz w ôbrazie', 'Şəkildə-Şəkil',
    'Εικόνα εντός εικόνας', 'Выява ў выяве', 'Зображення в зображенні', 'Картина в картината',
    'Картинка в картинке', 'Картинка в картинці', 'Расм-дар-расм', 'Слика во слика',
    'Слика у слици', 'Суреттегі сурет', 'Նկարը նկարում', 'Նկար֊նկարում', 'תמונה בתוך תמונה',
    'تصویر میں تصویر', 'تصویر وِچ تصویر', 'تصویردرتصویر', 'شؽوات من شؽوات', 'فديو معترِض',
    'نافذة ضمن النافذة', 'وێنە-لەناو-وێنە', 'चित्रात-चित्र', 'पिक्चर में पिक्चर',
    'पिक्चर-इन-पिक्चर', 'सावगारि-गेजेरौ-सावगारि', 'ছবির-মধ্যে-ছবি', 'ছবিৰ-ওপৰত-ছবি',
    'ਤਸਵੀਰ-ਚ-ਤਸਵੀਰ', 'ચિત્રમાં ચિત્ર', 'பிக்ச்சர்-இன்-பிக்ச்சர்', 'చిత్రంలో చిత్రం',
    'ಚಿತ್ರದಲ್ಲಿ ಚಿತ್ರ', 'ചിത്രത്തിനുള്ളിലെ ചിത്രം', 'ചിത്രത്തിൽ ചിത്രം', 'රූපයෙන් රූපයට',
    'การแสดงภาพซ้อนภาพ', 'ภาพซ้อนภาพ', 'ရုပ်ပုံ -ထဲမှ- ရုပ်ပုံ', 'ეკრანი-ეკრანში', 'በሥዕል ውስጥ ሥዕል',
    'ᱪᱤᱛᱟᱹᱨᱼᱵᱷᱤᱛᱨᱤᱼᱪᱤᱛᱟᱹᱨ', 'ピクチャー イン ピクチャー', '子母畫面', '画中画', '화면 속 화면',
];

// Spaces, dashes and case differ between browsers.
const simplify = title => title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
const known = new Set(TITLES.map(simplify));

// Any page can be about picture-in-picture, so the title has to match completely.
export function isPiPTitle(title) {
    return known.has(simplify(title ?? ''));
}
