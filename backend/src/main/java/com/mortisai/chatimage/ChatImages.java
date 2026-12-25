package com.mortisai.chatimage;

import com.mortisai.portrait.PortraitImages;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.*;
import javax.imageio.*;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import org.springframework.stereotype.Component;
import org.springframework.web.multipart.MultipartFile;

/**
 * Turns an upload into a stored chat image. Only decoded pixels survive: re-encoding drops EXIF (location, device)
 * and any non-image payload. The long edge is bounded so a model request stays within vision input limits.
 */
@Component
public class ChatImages {
    /** Anthropic's recommended long edge; OpenAI and xAI downscale larger inputs themselves. */
    public static final int MAX_EDGE = 1568, THUMBNAIL_EDGE = 384;

    public static final int MAX_STORED = 12 * 1024 * 1024, MAX_THUMBNAIL = 1024 * 1024;
    static final float JPEG_QUALITY = 0.86f;

    public record Encoded(byte[] bytes, String contentType, int width, int height, byte[] thumbnail) {}

    private final PortraitImages decoder;

    public ChatImages(PortraitImages decoder) {
        this.decoder = decoder;
    }

    public Encoded normalize(MultipartFile upload) {
        return decoder.decode(upload, ChatImages::encode);
    }

    static Encoded encode(BufferedImage original) throws IOException {
        BufferedImage image = scaled(original, MAX_EDGE);
        try {
            boolean alpha = translucent(image);
            byte[] bytes = write(image, alpha, MAX_STORED);
            byte[] thumbnail = null;
            if (Math.max(image.getWidth(), image.getHeight()) > THUMBNAIL_EDGE) {
                BufferedImage small = scaled(image, THUMBNAIL_EDGE);
                try {
                    thumbnail = write(small, alpha, MAX_THUMBNAIL);
                } finally {
                    small.flush();
                }
            }
            return new Encoded(
                    bytes, alpha ? "image/png" : "image/jpeg", image.getWidth(), image.getHeight(), thumbnail);
        } finally {
            if (image != original) image.flush();
        }
    }

    public record Preview(byte[] bytes, String contentType) {}

    /** A bounded preview: JPEG when opaque, PNG when transparent. {@code turn} may return a reoriented copy. */
    public static Preview preview(
            BufferedImage original, int edge, int transparentEdge, java.util.function.UnaryOperator<BufferedImage> turn)
            throws IOException {
        boolean alpha = translucent(original);
        BufferedImage small = scaled(original, alpha ? transparentEdge : edge);
        BufferedImage turned = turn.apply(small);
        try {
            return new Preview(write(turned, alpha, MAX_THUMBNAIL), alpha ? "image/png" : "image/jpeg");
        } finally {
            if (turned != small) turned.flush();
            if (small != original) small.flush();
        }
    }

    /** Halves repeatedly before the final bicubic step, so large reductions do not alias. */
    static BufferedImage scaled(BufferedImage source, int edge) {
        int longest = Math.max(source.getWidth(), source.getHeight());
        if (longest <= edge) return source;
        double ratio = (double) edge / longest;
        int targetWidth = Math.max(1, (int) Math.round(source.getWidth() * ratio));
        int targetHeight = Math.max(1, (int) Math.round(source.getHeight() * ratio));
        BufferedImage current = source;
        int width = source.getWidth(), height = source.getHeight();
        do {
            width = Math.max(targetWidth, width / 2);
            height = Math.max(targetHeight, height / 2);
            var next = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
            var graphics = next.createGraphics();
            try {
                graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
                graphics.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
                graphics.drawImage(current, 0, 0, width, height, null);
            } finally {
                graphics.dispose();
            }
            if (current != source) current.flush();
            current = next;
        } while (width != targetWidth || height != targetHeight);
        return current;
    }

    static boolean translucent(BufferedImage image) {
        if (!image.getColorModel().hasAlpha()) return false;
        var alpha = image.getAlphaRaster();
        int[] row = new int[image.getWidth()];
        for (int y = 0; y < image.getHeight(); y++) {
            alpha.getPixels(0, y, image.getWidth(), 1, row);
            for (int value : row) if (value != 255) return true;
        }
        return false;
    }

    private static byte[] write(BufferedImage image, boolean alpha, int limit) throws IOException {
        var output = new ByteArrayOutputStream();
        if (alpha) {
            if (!ImageIO.write(image, "png", output)) throw new IOException("PNG writer unavailable");
        } else {
            var rgb = new BufferedImage(image.getWidth(), image.getHeight(), BufferedImage.TYPE_INT_RGB);
            var graphics = rgb.createGraphics();
            try {
                graphics.drawImage(image, 0, 0, null);
            } finally {
                graphics.dispose();
            }
            var writer = ImageIO.getImageWritersByFormatName("jpeg").next();
            try (var stream = new MemoryCacheImageOutputStream(output)) {
                var parameters = writer.getDefaultWriteParam();
                parameters.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                parameters.setCompressionQuality(JPEG_QUALITY);
                writer.setOutput(stream);
                writer.write(null, new IIOImage(rgb, null, null), parameters);
            } finally {
                writer.dispose();
                rgb.flush();
            }
        }
        if (output.size() < 1 || output.size() > limit) throw new IOException("Encoded image too large");
        return output.toByteArray();
    }
}
