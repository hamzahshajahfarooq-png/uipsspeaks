const conventional = new Map(Object.entries({
  محمد: "Mohammed", احمد: "Ahmed", محمود: "Mahmoud", مصطفى: "Mostafa", علي: "Ali",
  عمر: "Omar", عمرو: "Amr", عثمان: "Othman", ابراهيم: "Ibrahim", اسماعيل: "Ismail",
  اسحاق: "Ishaq", يوسف: "Yousef", يعقوب: "Yaqoub", يونس: "Younes", ياسين: "Yassin",
  يحيى: "Yahya", زكريا: "Zakaria", ادم: "Adam", نوح: "Noah", موسى: "Mousa",
  عيسى: "Issa", سليمان: "Sulaiman", داود: "Dawood", حمزة: "Hamza", حمزه: "Hamza",
  حسن: "Hassan", حسين: "Hussein", خالد: "Khalid", وليد: "Waleed", طارق: "Tarek",
  زياد: "Ziad", زيد: "Zaid", سعيد: "Saeed", سعد: "Saad", سعود: "Saud",
  راشد: "Rashid", رايشد: "Rashid", ماجد: "Majid", ناصر: "Nasser", منصور: "Mansour",
  جاسم: "Jassim", جاسر: "Jasser", سامي: "Sami", سامر: "Samer", احمده: "Ahmed",
  كريم: "Karim", مالك: "Malik", مروان: "Marwan", معاذ: "Muath", انس: "Anas",
  اياد: "Iyad", ايمن: "Ayman", امين: "Amin", امير: "Amir", هيثم: "Haitham",
  هاشم: "Hashem", بلال: "Bilal", باسل: "Basel", فارس: "Fares", فراس: "Firas",
  حمد: "Hamad", سلطان: "Sultan", خليفة: "Khalifa", راكان: "Rakan", زايد: "Zayed",
  فاطمة: "Fatima", فاطمه: "Fatima", مريم: "Maryam", ماريام: "Maryam", عائشة: "Aisha",
  عايشة: "Aisha", عايشه: "Aisha", عائشه: "Aisha", خديجة: "Khadija", زينب: "Zainab",
  سارة: "Sara", ساره: "Sara", ريم: "Reem", رنا: "Rana", رانيا: "Rania", ليلى: "Layla",
  ليلي: "Layla", لينا: "Lina", ليان: "Layan", ليانا: "Liana", لانا: "Lana",
  سلمى: "Salma", سلامة: "Salama", اليازية: "Al Yazia", ميرة: "Meera", نور: "Noor",
  نورة: "Noora", نوره: "Noora", منيرة: "Muneera", منى: "Mona", مها: "Maha",
  روان: "Rawan", ريمان: "Reeman", ريتال: "Retal", رتيل: "Rateel", جنى: "Jana",
  جود: "Joud", جوري: "Jouri", حور: "Hoor", حورية: "Houriya", حلا: "Hala",
  حنان: "Hanan", اية: "Aya", ايات: "Ayat", ايمان: "Eman", امل: "Amal",
  لمى: "Lama", شهد: "Shahd", فرح: "Farah", دعاء: "Doaa", هنا: "Hana",
  هدى: "Huda", يارا: "Yara", هيا: "Haya", شيخة: "Shaikha", شيخه: "Shaikha",
  موزة: "Moza", موزه: "Moza", عفراء: "Afra", شمة: "Shamma", شما: "Shamma",
  العنود: "Al Anoud", العنودى: "Al Anoud", لطيفة: "Latifa", لطيفه: "Latifa",
  عبد: "Abd", الله: "Allah", عبدالله: "Abdullah", عبدالرحمن: "Abdulrahman",
  عبدالعزيز: "Abdulaziz", عبدالكريم: "Abdulkarim", عبداللطيف: "Abdullatif",
  عبدالملك: "Abdulmalik", عبدالمجيد: "Abdulmajid", عبدالقادر: "Abdulqader",
  عبدالسلام: "Abdulsalam", عبدالحكيم: "Abdulhakim", عبدالفتاح: "Abdulfattah",
  عبدالحميد: "Abdulhamid", عبدالرحيم: "Abdulrahim", عبدالوهاب: "Abdulwahab",
  بن: "Bin", ابن: "Ibn", بنت: "Bint", ابو: "Abu", ال: "Al",
}));

const letters = {
  ا: "a", ب: "b", ت: "t", ث: "th", ج: "j", ح: "h", خ: "kh", د: "d",
  ذ: "dh", ر: "r", ز: "z", س: "s", ش: "sh", ص: "s", ض: "d", ط: "t",
  ظ: "dh", ع: "a", غ: "gh", ف: "f", ق: "q", ك: "k", ل: "l", م: "m",
  ن: "n", ه: "h", و: "ou", ي: "i", ى: "a", ة: "a", ؤ: "w", ئ: "y",
  ء: "", پ: "p", چ: "ch", ڤ: "v", گ: "g", ی: "i", ک: "k",
};

function transliterateWord(word) {
  const normalized = word.normalize("NFKD").replace(/\p{Mark}|ـ/gu, "");
  if (conventional.has(normalized)) return conventional.get(normalized);
  if (normalized.startsWith("ال") && normalized.length > 2) return "Al " + transliterateWord(normalized.slice(2));
  const characters = Array.from(normalized);
  const latin = characters.map((character, index) => {
    if (index === 0 && character === "ي") return "ya";
    if (index === 0 && character === "و") return "wa";
    const mapped = letters[character] ?? character;
    if (index === 0 && /^[a-z]+$/.test(mapped) && !/[aeiou]/.test(mapped)
        && /^[^aeiou]+$/.test(letters[characters[1]] ?? "")) return mapped + "a";
    return mapped;
  }).join("");
  return latin.charAt(0).toUpperCase() + latin.slice(1);
}

export function englishStudentName(name) {
  return name.replace(/\p{Script=Arabic}[\p{Script=Arabic}\p{Mark}]*/gu, transliterateWord);
}
