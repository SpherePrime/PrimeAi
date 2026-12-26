import { ImageGeneration, type AiImage } from "astra-plugin-sdk";

export function videoReference(attachments: readonly AiImage[], useReference?: boolean): string | undefined {
  if (useReference === false) return undefined;
  if (attachments.length > 1) throw new Error("Для видео прикрепите только одно фото.");
  const [photo] = attachments;
  if (!photo) {
    if (useReference) {
      throw new Error("Astra не передала фото. Прикрепите его к сообщению с запросом и разрешите плагину получать вложения.");
    }
    return undefined;
  }
  if (photo.data.length > 10 * 1024 * 1024) throw new Error("Размер фото не должен превышать 10 МиБ.");
  if (!ImageGeneration.mimeTypeOf(photo.data)) throw new Error("Прикрепите фото в формате PNG, JPEG или WebP.");
  return photo.data.toString("base64");
}
