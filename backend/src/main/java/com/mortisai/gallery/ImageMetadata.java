package com.mortisai.gallery;

import com.mortisai.common.exception.InvalidReferenceException;
import java.io.ByteArrayOutputStream;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.util.Set;

/**
 * Removes metadata (location, device, comments, embedded previews) from a PNG, JPEG or WebP without re-encoding its
 * pixels. Only parts known to affect rendering are kept, so anything unrecognized is dropped.
 */
final class ImageMetadata {
    private static final Set<String> PNG = Set.of(
            "IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "cICP", "sBIT", "bKGD", "pHYs");
    private static final Set<String> WEBP = Set.of("VP8 ", "VP8L", "VP8X", "ALPH", "ICCP");
    /** VP8X flags announcing EXIF and XMP chunks. */
    private static final int WEBP_METADATA = 0x08 | 0x04;

    private ImageMetadata() {}

    static byte[] strip(byte[] image) {
        try {
            return switch (image[0]) {
                case (byte) 0x89 -> png(image);
                case (byte) 0xFF -> jpeg(image);
                default -> webp(image);
            };
        } catch (IndexOutOfBoundsException malformed) {
            throw invalid();
        }
    }

    private static InvalidReferenceException invalid() {
        return new InvalidReferenceException("The image is damaged.");
    }

    private static byte[] png(byte[] image) {
        var output = new ByteArrayOutputStream(image.length);
        output.write(image, 0, 8);
        for (int at = 8; at < image.length; ) {
            int length = ByteBuffer.wrap(image).getInt(at);
            if (length < 0 || length > image.length - at - 12) throw invalid();
            String type = text(image, at + 4, 4);
            if (PNG.contains(type)) output.write(image, at, length + 12);
            if (type.equals("IEND")) return output.toByteArray();
            at += length + 12;
        }
        throw invalid();
    }

    private static byte[] webp(byte[] original) {
        byte[] image = original.clone();
        var output = new ByteArrayOutputStream(image.length);
        output.write(image, 0, 12);
        for (int at = 12; at < image.length; ) {
            int length = ByteBuffer.wrap(image).order(ByteOrder.LITTLE_ENDIAN).getInt(at + 4);
            if (length < 0 || length > image.length - at - 8) throw invalid();
            int size = Math.min(8 + length + (length & 1), image.length - at);
            String type = text(image, at, 4);
            if (type.equals("VP8X")) image[at + 8] &= (byte) ~WEBP_METADATA;
            if (WEBP.contains(type)) output.write(image, at, size);
            at += size;
        }
        byte[] result = output.toByteArray();
        ByteBuffer.wrap(result).order(ByteOrder.LITTLE_ENDIAN).putInt(4, result.length - 8);
        return result;
    }

    private static byte[] jpeg(byte[] image) {
        var output = new ByteArrayOutputStream(image.length);
        output.write(image, 0, 2);
        int orientation = GalleryImages.orientation(image);
        if (orientation != 1) output.writeBytes(orientationSegment(orientation));
        for (int at = 2; ; ) {
            if ((image[at] & 255) != 0xFF) throw invalid();
            int marker = image[at + 1] & 255;
            if (marker == 0xFF) { // Fill byte.
                at++;
                continue;
            }
            if (marker == 0xD9) {
                // Whatever follows is not this image: phones append previews and videos with their own metadata.
                output.write(image, at, 2);
                return output.toByteArray();
            }
            int end = at + 2 + (ByteBuffer.wrap(image).getShort(at + 2) & 0xFFFF);
            if (end < at + 4 || end > image.length) throw invalid();
            if (marker == 0xDA) end = scanEnd(image, end);
            if (keeps(image, at, marker)) output.write(image, at, end - at);
            at = end;
        }
    }

    /** The next marker after entropy-coded data, where FF00 is a literal FF and FFD0-FFD7 are restart markers. */
    private static int scanEnd(byte[] image, int at) {
        while (true) {
            if ((image[at] & 255) == 0xFF) {
                int next = image[at + 1] & 255;
                if (next != 0 && (next < 0xD0 || next > 0xD7)) return at;
            }
            at++;
        }
    }

    private static boolean keeps(byte[] image, int at, int marker) {
        if (marker == 0xFE) return false;
        if (marker < 0xE0 || marker > 0xEF) return true;
        // Of the application segments only these change how the pixels are shown.
        // A JFIF segment longer than 16 bytes carries a preview.
        return marker == 0xE0
                        && image[at + 2] == 0
                        && image[at + 3] == 16
                        && text(image, at + 4, 5).equals("JFIF\0")
                || marker == 0xE2 && text(image, at + 4, 12).equals("ICC_PROFILE\0")
                || marker == 0xEE && text(image, at + 4, 5).equals("Adobe");
    }

    /** An EXIF segment that holds nothing but the orientation. */
    private static byte[] orientationSegment(int orientation) {
        return ByteBuffer.allocate(36)
                .putShort((short) 0xFFE1)
                .putShort((short) 34)
                .put("Exif\0\0MM".getBytes(StandardCharsets.US_ASCII))
                .putShort((short) 42)
                .putInt(8)
                .putShort((short) 1)
                .putShort((short) 0x0112)
                .putShort((short) 3)
                .putInt(1)
                .putShort((short) orientation)
                .array();
    }

    private static String text(byte[] bytes, int offset, int size) {
        return new String(bytes, offset, size, StandardCharsets.US_ASCII);
    }
}
