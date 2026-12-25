package com.mortisai.gallery;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.common.exception.InvalidReferenceException;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import javax.imageio.*;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ImageMetadataTest {
    private static byte[] concat(byte[]... parts) {
        var output = new ByteArrayOutputStream();
        for (byte[] part : parts) output.writeBytes(part);
        return output.toByteArray();
    }

    private static byte[] ascii(String text) {
        return text.getBytes(StandardCharsets.ISO_8859_1);
    }

    private static byte[] segment(int marker, String body) {
        return ByteBuffer.allocate(4 + body.length())
                .putShort((short) (0xFF00 | marker))
                .putShort((short) (2 + body.length()))
                .put(ascii(body))
                .array();
    }

    private static byte[] jpeg(boolean progressive) throws IOException {
        var image = new BufferedImage(64, 48, BufferedImage.TYPE_INT_RGB);
        for (int i = 0; i < 64 * 48; i++) image.setRGB(i % 64, i / 64, i * 7919);
        var output = new ByteArrayOutputStream();
        var writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        try (var stream = new MemoryCacheImageOutputStream(output)) {
            var parameters = writer.getDefaultWriteParam();
            if (progressive) parameters.setProgressiveMode(ImageWriteParam.MODE_DEFAULT);
            writer.setOutput(stream);
            writer.write(null, new IIOImage(image, null, null), parameters);
        } finally {
            writer.dispose();
        }
        return output.toByteArray();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void jpegsKeepOnlyTheirPixelsAndColourProfile(boolean progressive) throws IOException {
        byte[] plain = jpeg(progressive);
        byte[] start = Arrays.copyOf(plain, 2), rest = Arrays.copyOfRange(plain, 2, plain.length);
        byte[] profile = segment(0xE2, "ICC_PROFILE\0\1\1profile");
        byte[] tagged = concat(
                start,
                segment(0xE1, "Exif\0\0SECRET"),
                segment(0xE1, "http://ns.adobe.com/xap/1.0/\0SECRET"),
                profile,
                segment(0xE2, "MPF\0SECRET"),
                segment(0xED, "Photoshop SECRET"),
                segment(0xFE, "SECRET"),
                rest,
                // A second image, as phones append for previews and motion photos.
                start,
                segment(0xE1, "Exif\0\0SECRET"),
                rest);
        assertThat(ImageMetadata.strip(tagged)).isEqualTo(concat(start, profile, rest));
    }

    @Test
    void jpegsKeepTheirOrientation() throws IOException {
        byte[] rotated = GalleryImagesTest.jpeg(6);
        byte[] stripped = ImageMetadata.strip(concat(
                Arrays.copyOf(rotated, 38), segment(0xFE, "SECRET"), Arrays.copyOfRange(rotated, 38, rotated.length)));
        assertThat(stripped).isEqualTo(rotated);
    }

    private static byte[] riff(String type, String body) {
        return ByteBuffer.allocate(8 + body.length() + (body.length() & 1))
                .order(ByteOrder.LITTLE_ENDIAN)
                .put(ascii(type))
                .putInt(body.length())
                .put(ascii(body))
                .array();
    }

    private static byte[] webp(byte[]... chunks) {
        byte[] body = concat(chunks);
        return concat(
                ByteBuffer.allocate(12)
                        .order(ByteOrder.LITTLE_ENDIAN)
                        .put(ascii("RIFF"))
                        .putInt(4 + body.length)
                        .put(ascii("WEBP"))
                        .array(),
                body);
    }

    @Test
    void webpsLoseMetadataChunksAndTheirFlags() {
        String size = "\0\0\0\7\0\0\7\0\0";
        byte[] tagged = webp(
                riff("VP8X", (char) 0x3C + size),
                riff("ICCP", "profile"),
                riff("VP8L", "pixels"),
                riff("EXIF", "SECRET!"),
                riff("XMP ", "SECRET"));
        assertThat(ImageMetadata.strip(tagged))
                .isEqualTo(webp(riff("VP8X", (char) 0x30 + size), riff("ICCP", "profile"), riff("VP8L", "pixels")));
    }

    @Test
    void damagedImagesAreRefused() throws IOException {
        byte[] plain = jpeg(false);
        assertThatThrownBy(() -> ImageMetadata.strip(Arrays.copyOf(plain, plain.length - 2)))
                .isInstanceOf(InvalidReferenceException.class);
        assertThatThrownBy(() -> ImageMetadata.strip(new byte[] {(byte) 0x89, 'P', 'N', 'G', 13, 10, 26, 10, 0, 0}))
                .isInstanceOf(InvalidReferenceException.class);
    }
}
