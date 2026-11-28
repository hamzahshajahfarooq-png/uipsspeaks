import QRCode from "qrcode";
export { readSheet as readXlsx } from "read-excel-file/browser";
export const qrImage = (value, options) => QRCode.toDataURL(value, options);
