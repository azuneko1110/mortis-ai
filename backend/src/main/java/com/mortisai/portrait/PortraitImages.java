package com.mortisai.portrait;

import static com.mortisai.portrait.Portraits.*;

import com.mortisai.common.exception.InvalidReferenceException;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Semaphore;
import javax.imageio.*;
import javax.imageio.stream.*;
import org.springframework.stereotype.Component;
import org.springframework.web.multipart.MultipartFile;

@Component
public class PortraitImages {
    private final Semaphore decoding = new Semaphore(1, true);

    private InvalidReferenceException invalid() {
        return new InvalidReferenceException(
                "Upload a valid static PNG, JPEG or WebP within the size limit and 4096 × 4096 pixels.");
    }

    public Image validate(MultipartFile upload) {
        return decode(upload, normalized -> {
            var bytesOut = new LimitedOutput();
            if (!ImageIO.write(normalized, "png", bytesOut)) throw invalid();
            return new Image(
                    bytesOut.toByteArray(), normalized.getWidth(), normalized.getHeight(), thumbnail(normalized));
        });
    }

    /** Receives the validated, metadata-free ARGB pixels; the image is flushed after it returns. */
    @FunctionalInterface
    public interface Normalized<T> {
        T use(BufferedImage normalized) throws IOException;
    }

    /**
     * Validates a static PNG, JPEG or WebP upload and hands its decoded pixels to {@code use}. Uploads share one
     * decoding slot, which bounds the memory of full-size decodes across portraits and chat images.
     */
    public <T> T decode(MultipartFile upload, Normalized<T> use) {
        return decode(upload, MAX_UPLOAD, use);
    }

    public <T> T decode(MultipartFile upload, int maxUpload, Normalized<T> use) {
        if (upload == null || upload.isEmpty() || upload.getSize() > maxUpload) throw invalid();
        try {
            // Stay within the memory budget while accommodating overlapping chat and portrait uploads.
            if (!decoding.tryAcquire(5, java.util.concurrent.TimeUnit.SECONDS))
                throw new InvalidReferenceException("Another image is being processed. Try again shortly.");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new InvalidReferenceException("Image processing interrupted.");
        }
        try (var stream = upload.getInputStream()) {
            byte[] bytes = stream.readNBytes(maxUpload + 1);
            if (bytes.length < 12 || bytes.length > maxUpload) throw invalid();
            String format = signature(bytes);
            rejectAnimation(bytes, format);
            if (format.equals("JPEG")
                    && (bytes[bytes.length - 2] != (byte) 255 || bytes[bytes.length - 1] != (byte) 217))
                throw invalid();
            try (var input = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
                var readers = ImageIO.getImageReaders(input);
                if (!readers.hasNext()) throw invalid();
                var reader = readers.next();
                try {
                    final boolean[] warning = {false};
                    reader.addIIOReadWarningListener((source, message) -> {
                        if (!message.equals("Uncompressed WebP alpha not implemented")) warning[0] = true;
                    });
                    reader.setInput(input, false, true);
                    int width = reader.getWidth(0), height = reader.getHeight(0);
                    if (width < 1
                            || height < 1
                            || width > MAX_DIMENSION
                            || height > MAX_DIMENSION
                            || !reader.getFormatName().equalsIgnoreCase(format)) throw invalid();
                    if (reader.getNumImages(true) != 1) throw invalid();
                    BufferedImage image = reader.read(0);
                    if (warning[0]) {
                        if (image != null) image.flush();
                        throw invalid();
                    }
                    if (image == null || image.getWidth() != width || image.getHeight() != height) throw invalid();
                    var normalized = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
                    var graphics = normalized.createGraphics();
                    try {
                        graphics.drawImage(image, 0, 0, null);
                    } finally {
                        graphics.dispose();
                        image.flush();
                    }
                    if (format.equals("WebP")) restoreRawWebpAlpha(bytes, normalized);
                    try {
                        return use.use(normalized);
                    } finally {
                        normalized.flush();
                    }
                } finally {
                    reader.dispose();
                }
            }
        } catch (IOException | RuntimeException error) {
            throw invalid();
        } finally {
            decoding.release();
        }
    }
    // All avatar surfaces use a square object-cover box, up to 80 CSS pixels.
    // Scale the normalized pixels (including restored alpha) without changing their orientation.
    static final int AVATAR_EDGE = 256;

    private byte[] thumbnail(BufferedImage original) throws IOException {
        int longest = Math.max(original.getWidth(), original.getHeight());
        if (longest <= AVATAR_EDGE) return null;
        int crop = Math.min(original.getWidth(), original.getHeight());
        int x = (original.getWidth() - crop) / 2;
        int y = (original.getHeight() - crop) / 2;
        int edge = Math.min(crop, AVATAR_EDGE);
        var thumbnail = new BufferedImage(edge, edge, BufferedImage.TYPE_INT_ARGB);
        try {
            var graphics = thumbnail.createGraphics();
            try {
                graphics.setRenderingHint(
                        java.awt.RenderingHints.KEY_INTERPOLATION, java.awt.RenderingHints.VALUE_INTERPOLATION_BICUBIC);
                graphics.drawImage(original, 0, 0, edge, edge, x, y, x + crop, y + crop, null);
            } finally {
                graphics.dispose();
            }
            var output = new ByteArrayOutputStream();
            if (!ImageIO.write(thumbnail, "png", output)) throw invalid();
            return output.toByteArray();
        } finally {
            thumbnail.flush();
        }
    }

    private String signature(byte[] b) {
        if (b[0] == (byte) 137 && text(b, 1, 3).equals("PNG") && b[4] == 13 && b[5] == 10 && b[6] == 26 && b[7] == 10)
            return "png";
        if (b[0] == (byte) 255 && b[1] == (byte) 216 && b[2] == (byte) 255) return "JPEG";
        if (text(b, 0, 4).equals("RIFF") && text(b, 8, 4).equals("WEBP")) return "WebP";
        throw invalid();
    }

    private static String text(byte[] b, int offset, int size) {
        return new String(b, offset, size, StandardCharsets.US_ASCII);
    }

    private void rejectAnimation(byte[] bytes, String format) {
        if (format.equals("png")) {
            int offset = 8;
            boolean end = false;
            while (offset + 12 <= bytes.length) {
                long length =
                        Integer.toUnsignedLong(ByteBuffer.wrap(bytes, offset, 4).getInt());
                if (length > bytes.length - offset - 12) throw invalid();
                String type = text(bytes, offset + 4, 4);
                var crc = new java.util.zip.CRC32();
                crc.update(bytes, offset + 4, (int) length + 4);
                if (crc.getValue()
                        != Integer.toUnsignedLong(ByteBuffer.wrap(bytes, offset + 8 + (int) length, 4)
                                .getInt())) throw invalid();
                if (offset == 8 && (!type.equals("IHDR") || length != 13)
                        || offset != 8 && type.equals("IHDR")
                        || type.equals("IEND") && length != 0) throw invalid();
                if (type.equals("acTL") || type.equals("fcTL") || type.equals("fdAT")) throw invalid();
                offset += (int) length + 12;
                if (type.equals("IEND")) {
                    end = true;
                    break;
                }
            }
            if (!end || offset != bytes.length) throw invalid();
        } else if (format.equals("WebP")) {
            long size = Integer.toUnsignedLong(
                    ByteBuffer.wrap(bytes, 4, 4).order(ByteOrder.LITTLE_ENDIAN).getInt());
            if (size + 8 != bytes.length) throw invalid();
            int offset = 12;
            while (offset + 8 <= bytes.length) {
                String type = text(bytes, offset, 4);
                long length = Integer.toUnsignedLong(ByteBuffer.wrap(bytes, offset + 4, 4)
                        .order(ByteOrder.LITTLE_ENDIAN)
                        .getInt());
                if (length > bytes.length - offset - 8) throw invalid();
                if (type.equals("ANIM")
                        || type.equals("ANMF")
                        || type.equals("VP8X") && length > 0 && (bytes[offset + 8] & 2) != 0) throw invalid();
                offset += 8 + (int) length + ((int) length & 1);
            }
            if (offset != bytes.length) throw invalid();
        }
    }
    // TwelveMonkeys decodes compressed alpha but leaves raw ALPH opaque. Decode the bounded
    // byte plane specified by https://developers.google.com/speed/webp/docs/riff_container.
    private void restoreRawWebpAlpha(byte[] bytes, BufferedImage image) {
        for (int offset = 12; offset + 8 <= bytes.length; ) {
            int length = ByteBuffer.wrap(bytes, offset + 4, 4)
                    .order(ByteOrder.LITTLE_ENDIAN)
                    .getInt();
            if (text(bytes, offset, 4).equals("ALPH")) {
                if (length < 1) throw invalid();
                int flags = bytes[offset + 8] & 255, compression = flags & 3, filter = (flags >> 2) & 3;
                if ((flags >> 6) != 0 || ((flags >> 4) & 3) > 1 || compression > 1) throw invalid();
                if (compression == 1) return;
                int width = image.getWidth(), height = image.getHeight();
                if (length != 1 + width * height) throw invalid();
                int[] previous = new int[width];
                int position = offset + 9;
                for (int y = 0; y < height; y++) {
                    int left = 0, topLeft = 0;
                    for (int x = 0; x < width; x++) {
                        int top = previous[x];
                        int predictor = switch (filter) {
                            case 0 -> 0;
                            case 1 -> x > 0 ? left : y > 0 ? top : 0;
                            case 2 -> y > 0 ? top : x > 0 ? left : 0;
                            default -> x == 0 ? top : y == 0 ? left : Math.clamp(left + top - topLeft, 0, 255);
                        };
                        int alpha = ((bytes[position++] & 255) + predictor) & 255;
                        image.setRGB(x, y, (image.getRGB(x, y) & 0x00ffffff) | (alpha << 24));
                        previous[x] = alpha;
                        left = alpha;
                        topLeft = top;
                    }
                }
                return;
            }
            offset += 8 + length + (length & 1);
        }
    }

    private static class LimitedOutput extends ByteArrayOutputStream {
        @Override
        public synchronized void write(byte[] b, int offset, int length) {
            if (count + length > MAX_STORED) throw new IllegalArgumentException("Normalized portrait too large");
            super.write(b, offset, length);
        }

        @Override
        public synchronized void write(int value) {
            if (count >= MAX_STORED) throw new IllegalArgumentException("Normalized portrait too large");
            super.write(value);
        }
    }
}
