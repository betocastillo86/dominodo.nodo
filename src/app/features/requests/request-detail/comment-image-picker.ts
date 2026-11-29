import { signal } from '@angular/core';
import { Observable, of } from 'rxjs';
import { map } from 'rxjs/operators';

import {
  COMMENT_IMAGE_CONTENT_TYPES,
  COMMENT_IMAGE_MAX_BYTES,
  CommentAttachmentBody,
} from '../data-access/request.models';

/**
 * State of the optional image an administrator attaches to a comment or a
 * status change (API ADR-0033): the picked file, its local preview and the key
 * it was already uploaded under, so a failed command retries without sending
 * the bytes again. One instance per form; the detail owns two.
 */
export class CommentImagePicker {
  readonly file = signal<File | null>(null);
  readonly preview = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  readonly accept = COMMENT_IMAGE_CONTENT_TYPES.join(',');
  readonly maxLabel = `${COMMENT_IMAGE_MAX_BYTES / (1024 * 1024)} MB`;

  private uploaded: { file: File; attachment: CommentAttachmentBody } | null = null;

  select(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    this.error.set(null);
    if (!COMMENT_IMAGE_CONTENT_TYPES.includes(file.type)) {
      this.error.set('Solo puedes adjuntar imágenes JPG o PNG.');
      return;
    }
    if (file.size > COMMENT_IMAGE_MAX_BYTES) {
      this.error.set(`La imagen supera ${this.maxLabel}. Intenta con una más liviana.`);
      return;
    }
    this.clear();
    this.file.set(file);
    this.preview.set(URL.createObjectURL(file));
  }

  clear(): void {
    const preview = this.preview();
    if (preview) URL.revokeObjectURL(preview);
    this.file.set(null);
    this.preview.set(null);
    this.error.set(null);
    this.uploaded = null;
  }

  /**
   * The `attachments` array for the command: empty when nothing was picked,
   * otherwise the picked file uploaded once through `upload`.
   */
  attachments(
    upload: (file: File) => Observable<CommentAttachmentBody>,
  ): Observable<CommentAttachmentBody[]> {
    const file = this.file();
    if (!file) return of([]);
    if (this.uploaded?.file === file) return of([this.uploaded.attachment]);

    return upload(file).pipe(
      map((attachment) => {
        this.uploaded = { file, attachment };
        return [attachment];
      }),
    );
  }
}
