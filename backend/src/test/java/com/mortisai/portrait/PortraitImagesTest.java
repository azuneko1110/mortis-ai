package com.mortisai.portrait;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.common.exception.InvalidReferenceException;
import java.io.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.util.zip.CRC32;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockMultipartFile;

class PortraitImagesTest {
    final PortraitImages images = new PortraitImages();

    static byte[] fixture(String format) throws IOException {
        try (var input = PortraitImagesTest.class.getResourceAsStream("/portraits/static." + format)) {
            return input.readAllBytes();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"png", "jpeg", "webp"})
    void verifiesDecodedFormatAndNormalizesToPngIgnoringFilenameAndMime(String format) throws Exception {
        var result = images.validate(new MockMultipartFile("file", "../../portrait.svg", "text/html", fixture(format)));
        assertThat(result.width()).isEqualTo(4);
        assertThat(result.height()).isEqualTo(3);
        var decoded = ImageIO.read(new ByteArrayInputStream(result.bytes()));
        assertThat(decoded).isNotNull();
        assertThat(result.bytes()).startsWith((byte) 137, (byte) 80, (byte) 78, (byte) 71);
        if (!format.equals("jpeg")) assertThat(decoded.getRGB(3, 1) >>> 24).isZero();
    }

    @Test
    void largePortraitKeepsFullPixelsAndAvatarMatchesCenteredCover() throws Exception {
        var source = new java.awt.image.BufferedImage(1536, 1024, java.awt.image.BufferedImage.TYPE_INT_ARGB);
        var graphics = source.createGraphics();
        try {
            graphics.setColor(java.awt.Color.RED);
            graphics.fillRect(0, 0, 256, 1024); // Outside the avatar crop.
            graphics.setColor(java.awt.Color.BLUE);
            graphics.fillRect(256, 0, 512, 512);
            graphics.setColor(new java.awt.Color(0, 255, 0, 128));
            graphics.fillRect(768, 512, 512, 512);
        } finally {
            graphics.dispose();
        }
        var upload = new ByteArrayOutputStream();
        ImageIO.write(source, "png", upload);
        var image = images.validate(new MockMultipartFile("file", upload.toByteArray()));
        var original = ImageIO.read(new ByteArrayInputStream(image.bytes()));
        assertThat(original.getWidth()).isEqualTo(1536);
        assertThat(original.getHeight()).isEqualTo(1024);
        assertThat(original.getRGB(1, 1)).isEqualTo(java.awt.Color.RED.getRGB());
        assertThat(image.avatar()).startsWith((byte) 137, (byte) 80, (byte) 78, (byte) 71);
        var avatar = ImageIO.read(new ByteArrayInputStream(image.avatar()));
        assertThat(avatar.getWidth()).isEqualTo(256);
        assertThat(avatar.getHeight()).isEqualTo(256);
        for (int y : new int[] {32, 224})
            for (int x : new int[] {32, 224})
                assertThat(avatar.getRGB(x, y)).isEqualTo(original.getRGB(256 + 4 * x, 4 * y));
        assertThat(images.validate(new MockMultipartFile("file", fixture("png")))
                        .avatar())
                .isNull();
    }

    static byte[] compressed() throws IOException {
        try (var input = PortraitImagesTest.class.getResourceAsStream("/portraits/compressed.webp")) {
            return input.readAllBytes();
        }
    }

    @Test
    void compressedWebpAlphaIsPreserved() throws Exception {
        var result = images.validate(new MockMultipartFile("file", compressed()));
        assertThat(result.width()).isEqualTo(64);
        var decoded = ImageIO.read(new ByteArrayInputStream(result.bytes()));
        assertThat(decoded.getRGB(63, 32) >>> 24).isZero();
        assertThat(decoded.getRGB(0, 32) >>> 24).isBetween(120, 135);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "<svg xmlns='http://www.w3.org/2000/svg'></svg>",
                "GIF89a123456789",
                "not an image",
                "\u0089PNG malformed"
            })
    void invalidUnsupportedAndSpoofedImagesAreRejected(String text) {
        assertThatThrownBy(() -> images.validate(
                        new MockMultipartFile("file", "safe.png", "image/png", text.getBytes(StandardCharsets.UTF_8))))
                .isInstanceOf(InvalidReferenceException.class);
    }

    @Test
    void uploadSizeEmptyAndDimensionsAreBoundedBeforeDecoding() throws Exception {
        for (byte[] bytes : new byte[][] {new byte[0], new byte[Portraits.MAX_UPLOAD + 1]})
            assertThatThrownBy(() -> images.validate(new MockMultipartFile("file", bytes)))
                    .isInstanceOf(InvalidReferenceException.class);
        byte[] png = fixture("png");
        ByteBuffer.wrap(png, 16, 4).putInt(4097);
        CRC32 crc = new CRC32();
        crc.update(png, 12, 17);
        ByteBuffer.wrap(png, 29, 4).putInt((int) crc.getValue());
        assertThatThrownBy(() -> images.validate(new MockMultipartFile("file", png)))
                .isInstanceOf(InvalidReferenceException.class);
    }

    @ParameterizedTest
    @ValueSource(ints = {0, 1, 2, 3})
    void rawWebpAlphaFiltersRetainExactAlphaPlane(int filter) throws Exception {
        byte[] webp = fixture("webp");
        int offset = 12;
        while (!new String(webp, offset, 4, StandardCharsets.US_ASCII).equals("ALPH")) {
            int length = ByteBuffer.wrap(webp, offset + 4, 4)
                    .order(ByteOrder.LITTLE_ENDIAN)
                    .getInt();
            offset += 8 + length + (length & 1);
        }
        int[][] values = {{0, 40, 128, 255}, {1, 80, 170, 230}, {5, 90, 90, 200}};
        webp[offset + 8] = (byte) (filter << 2);
        for (int y = 0; y < 3; y++)
            for (int x = 0; x < 4; x++) {
                int left = x == 0 ? 0 : values[y][x - 1],
                        top = y == 0 ? 0 : values[y - 1][x],
                        corner = x == 0 || y == 0 ? 0 : values[y - 1][x - 1];
                int prediction = filter == 0
                        ? 0
                        : filter == 1
                                ? (x == 0 ? top : left)
                                : filter == 2
                                        ? (y == 0 ? left : top)
                                        : x == 0 ? top : y == 0 ? left : Math.clamp(left + top - corner, 0, 255);
                webp[offset + 9 + y * 4 + x] = (byte) (values[y][x] - prediction);
            }
        var result = images.validate(new MockMultipartFile("file", webp));
        var decoded = ImageIO.read(new ByteArrayInputStream(result.bytes()));
        for (int y = 0; y < 3; y++)
            for (int x = 0; x < 4; x++) assertThat(decoded.getRGB(x, y) >>> 24).isEqualTo(values[y][x]);
    }

    @Test
    void rejectsPngAndWebpAnimationContainers() throws Exception {
        byte[] png = fixture("png");
        var out = new ByteArrayOutputStream();
        out.write(png, 0, 33);
        var chunk = ByteBuffer.allocate(20)
                .putInt(8)
                .put("acTL".getBytes(StandardCharsets.US_ASCII))
                .putInt(2)
                .putInt(0);
        CRC32 crc = new CRC32();
        crc.update(chunk.array(), 4, 12);
        chunk.putInt((int) crc.getValue());
        out.write(chunk.array());
        out.write(png, 33, png.length - 33);
        assertThatThrownBy(() -> images.validate(new MockMultipartFile("file", out.toByteArray())))
                .isInstanceOf(InvalidReferenceException.class);
        byte[] webp = fixture("webp");
        var animated = ByteBuffer.allocate(webp.length + 8)
                .order(ByteOrder.LITTLE_ENDIAN)
                .put(webp)
                .put("ANIM".getBytes(StandardCharsets.US_ASCII))
                .putInt(0)
                .array();
        ByteBuffer.wrap(animated, 4, 4).order(ByteOrder.LITTLE_ENDIAN).putInt(animated.length - 8);
        assertThatThrownBy(() -> images.validate(new MockMultipartFile("file", animated)))
                .isInstanceOf(InvalidReferenceException.class);
    }

    @Test
    void pngChecksumsAndTruncatedJpegsAreRejected() throws Exception {
        byte[] png = fixture("png");
        png[29] ^= 1;
        assertThatThrownBy(() -> images.validate(new MockMultipartFile("file", png)))
                .isInstanceOf(InvalidReferenceException.class);
        byte[] jpeg = fixture("jpeg");
        assertThatThrownBy(() ->
                        images.validate(new MockMultipartFile("file", java.util.Arrays.copyOf(jpeg, jpeg.length - 2))))
                .isInstanceOf(InvalidReferenceException.class);
    }

    @Test
    void malformedTrailingDataAndTruncatedImagesAreRejected() throws Exception {
        byte[] png = fixture("png");
        assertThatThrownBy(() ->
                        images.validate(new MockMultipartFile("file", java.util.Arrays.copyOf(png, png.length - 5))))
                .isInstanceOf(InvalidReferenceException.class);
        assertThatThrownBy(() ->
                        images.validate(new MockMultipartFile("file", java.util.Arrays.copyOf(png, png.length + 8))))
                .isInstanceOf(InvalidReferenceException.class);
    }
}
