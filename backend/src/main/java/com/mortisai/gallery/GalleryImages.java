package com.mortisai.gallery;

import com.mortisai.chatimage.ChatImages;
import com.mortisai.common.exception.InvalidReferenceException;
import com.mortisai.portrait.PortraitImages;
import java.awt.geom.AffineTransform;
import java.awt.image.BufferedImage;
import java.nio.*;
import org.springframework.stereotype.Component;
import org.springframework.web.multipart.MultipartFile;

/**
 * Validates a gallery upload and derives its thumbnail. The image is never re-encoded, so the full-size view is
 * lossless; its metadata is removed because everyone can see the gallery.
 */
@Component
public class GalleryImages {
    public static final int MAX_UPLOAD = 10 * 1024 * 1024;
    /** About twice the widest grid column. Transparent thumbnails are PNG, so a smaller edge bounds their size. */
    static final int THUMBNAIL_EDGE = 720, TRANSPARENT_THUMBNAIL_EDGE = 480;

    public record Encoded(
            byte[] bytes, String contentType, int width, int height, byte[] thumbnail, String thumbnailType) {}

    private final PortraitImages decoder;

    public GalleryImages(PortraitImages decoder) {
        this.decoder = decoder;
    }

    public Encoded prepare(MultipartFile upload) {
        return decoder.decode(upload, MAX_UPLOAD, pixels -> {
            byte[] bytes = upload.getBytes();
            // The decoder has already matched the content against exactly these three signatures.
            String type = switch (bytes[0]) {
                case (byte) 0x89 -> "image/png";
                case (byte) 0xFF -> "image/jpeg";
                default -> "image/webp";
            };
            int orientation = type.equals("image/jpeg") ? orientation(bytes) : 1;
            boolean turned = orientation >= 5;
            var preview = ChatImages.preview(
                    pixels, THUMBNAIL_EDGE, TRANSPARENT_THUMBNAIL_EDGE, small -> oriented(small, orientation));
            return new Encoded(
                    ImageMetadata.strip(bytes),
                    type,
                    turned ? pixels.getHeight() : pixels.getWidth(),
                    turned ? pixels.getWidth() : pixels.getHeight(),
                    preview.bytes(),
                    preview.contentType());
        });
    }

    /** Browsers rotate a JPEG by its EXIF orientation; the thumbnail and stored size must agree with that. */
    static BufferedImage oriented(BufferedImage source, int orientation) {
        if (orientation == 1) return source;
        int w = source.getWidth(), h = source.getHeight();
        var transform = switch (orientation) {
            case 2 -> new AffineTransform(-1, 0, 0, 1, w, 0);
            case 3 -> new AffineTransform(-1, 0, 0, -1, w, h);
            case 4 -> new AffineTransform(1, 0, 0, -1, 0, h);
            case 5 -> new AffineTransform(0, 1, 1, 0, 0, 0);
            case 6 -> new AffineTransform(0, 1, -1, 0, h, 0);
            case 7 -> new AffineTransform(0, -1, -1, 0, h, w);
            case 8 -> new AffineTransform(0, -1, 1, 0, 0, w);
            default -> throw new InvalidReferenceException("Unsupported image orientation.");
        };
        boolean turned = orientation >= 5;
        var result = new BufferedImage(turned ? h : w, turned ? w : h, BufferedImage.TYPE_INT_ARGB);
        var graphics = result.createGraphics();
        try {
            graphics.drawImage(source, transform, null);
        } finally {
            graphics.dispose();
        }
        return result;
    }

    /** EXIF orientation 1-8 of a JPEG; anything missing or malformed means 1, as in browsers. */
    static int orientation(byte[] jpeg) {
        try {
            var data = ByteBuffer.wrap(jpeg);
            for (int at = 2; (data.get(at) & 255) == 0xFF; ) {
                int marker = data.get(at + 1) & 255;
                if (marker == 0xDA || marker == 0xD9) return 1;
                int length = data.getShort(at + 2) & 0xFFFF;
                if (length < 2) return 1;
                // "Exif\0\0", then a TIFF header whose offsets are relative to itself.
                if (marker == 0xE1 && length >= 16 && data.getInt(at + 4) == 0x45786966) {
                    var tiff = data.slice(at + 10, length - 8);
                    tiff.order(tiff.get(0) == 'I' ? ByteOrder.LITTLE_ENDIAN : ByteOrder.BIG_ENDIAN);
                    int directory = tiff.getInt(4);
                    int entries = tiff.getShort(directory) & 0xFFFF;
                    for (int i = 0; i < entries; i++) {
                        int entry = directory + 2 + i * 12;
                        if ((tiff.getShort(entry) & 0xFFFF) != 0x0112) continue;
                        int value = tiff.getShort(entry + 8);
                        return value >= 1 && value <= 8 ? value : 1;
                    }
                    return 1;
                }
                at += 2 + length;
            }
        } catch (IndexOutOfBoundsException malformed) {
            return 1;
        }
        return 1;
    }
}
