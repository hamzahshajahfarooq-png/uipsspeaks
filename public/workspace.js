export const termLabels = ["One", "Two", "Three"].map((term, index) =>
  [String(index + 1), "Speaking Test Term " + term]);

export function classLabel({ grade, section }) {
  const number = grade.match(/\d+/)?.[0];
  return number ? number + section.replace(/^Section\s+/i, "") : grade + " · " + section;
}

export function schoolSections(sections) {
  return sections.filter(({ grade }) => !/^(kg|kindergarten)[12]?$/.test(grade.toLowerCase().replace(/[^a-z0-9]/g, "")))
    .sort((a, b) => classLabel(a).localeCompare(classLabel(b), "en", { numeric: true }));
}
