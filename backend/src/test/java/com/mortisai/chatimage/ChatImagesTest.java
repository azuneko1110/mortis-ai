package com.mortisai.chatimage;

import static org.assertj.core.api.Assertions.*;

import com.mortisai.common.exception.InvalidReferenceException;
import com.mortisai.portrait.PortraitImages;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.charset.StandardCharsets;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;

class ChatImagesTest {
    private final ChatImages images = new ChatImages(new PortraitImages());

    private static byte[] encode(BufferedImage image, String format) throws IOException {
        var output = new ByteArrayOutputStream();
        assertThat(ImageIO.write(image, format, output)).isTrue();
        return output.toByteArray();
    }

    private static BufferedImage photo(int width, int height) {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        var graphics = image.createGraphics();
        graphics.setColor(Color.ORANGE);
        graphics.fillRect(0, 0, width, height);
        graphics.setColor(Color.BLUE);
        graphics.fillOval(width / 4, height / 4, width / 2, height / 2);
        graphics.dispose();
        return image;
    }

    private static MockMultipartFile upload(byte[] bytes) {
        return new MockMultipartFile("file", "photo.png", "image/png", bytes);
    }

    @Test
    void opaqueImagesAreBoundedReencodedAsJpegAndGetAThumbnail() throws Exception {
        var result = images.normalize(upload(encode(photo(3000, 2000), "png")));
        assertThat(result.contentType()).isEqualTo("image/jpeg");
        assertThat(result.width()).isEqualTo(ChatImages.MAX_EDGE);
        assertThat(result.height()).isEqualTo(1045);
        var stored = ImageIO.read(new ByteArrayInputStream(result.bytes()));
        assertThat(stored.getWidth()).isEqualTo(result.width());
        assertThat(stored.getHeight()).isEqualTo(result.height());
        // Re-encoding keeps pixels only: a JPEG starts with SOI and has no EXIF (APP1) segment.
        assertThat(result.bytes()[0]).isEqualTo((byte) 0xFF);
        assertThat(new String(result.bytes(), StandardCharsets.ISO_8859_1)).doesNotContain("Exif");
        var thumbnail = ImageIO.read(new ByteArrayInputStream(result.thumbnail()));
        assertThat(Math.max(thumbnail.getWidth(), thumbnail.getHeight())).isEqualTo(ChatImages.THUMBNAIL_EDGE);
    }

    @Test
    void transparentImagesStayPngAndSmallImagesNeedNoThumbnail() throws Exception {
        var image = new BufferedImage(40, 30, BufferedImage.TYPE_INT_ARGB);
        image.setRGB(0, 0, 0x00000000);
        image.setRGB(1, 0, 0xFF336699);
        var result = images.normalize(upload(encode(image, "png")));
        assertThat(result.contentType()).isEqualTo("image/png");
        assertThat(result.width()).isEqualTo(40);
        assertThat(result.thumbnail()).isNull();
        var stored = ImageIO.read(new ByteArrayInputStream(result.bytes()));
        assertThat(stored.getRGB(0, 0) >>> 24).isZero();
    }

    @Test
    void opaqueArgbImagesAreTreatedAsPhotos() throws Exception {
        var image = new BufferedImage(20, 20, BufferedImage.TYPE_INT_ARGB);
        var graphics = image.createGraphics();
        graphics.setColor(Color.GREEN);
        graphics.fillRect(0, 0, 20, 20);
        graphics.dispose();
        assertThat(images.normalize(upload(encode(image, "png"))).contentType()).isEqualTo("image/jpeg");
    }

    @Test
    void nonImagesGifsAndEmptyUploadsAreRejected() throws Exception {
        for (byte[] bytes : new byte[][] {
            new byte[0],
            "<svg xmlns='http://www.w3.org/2000/svg'/>".getBytes(StandardCharsets.UTF_8),
            encode(photo(8, 8), "gif")
        }) assertThatThrownBy(() -> images.normalize(upload(bytes))).isInstanceOf(InvalidReferenceException.class);
    }

    @Test
    void scalingKeepsAspectRatioAcrossRepeatedHalving() {
        var scaled = ChatImages.scaled(photo(4000, 100), 1568);
        assertThat(scaled.getWidth()).isEqualTo(1568);
        assertThat(scaled.getHeight()).isEqualTo(39);
        var unchanged = photo(10, 10);
        assertThat(ChatImages.scaled(unchanged, 1568)).isSameAs(unchanged);
    }

    @Test
    void concurrentUploadsShareOneDecoderWithoutDroppingImages() throws Exception {
        var bytes = encode(photo(1600, 1200), "png");
        var barrier = new java.util.concurrent.CyclicBarrier(4);
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(4)) {
            var results = new java.util.ArrayList<java.util.concurrent.Future<ChatImages.Encoded>>();
            for (int i = 0; i < 4; i++)
                results.add(pool.submit(() -> {
                    barrier.await(5, java.util.concurrent.TimeUnit.SECONDS);
                    return images.normalize(upload(bytes));
                }));
            for (var result : results) assertThat(result.get().width()).isEqualTo(ChatImages.MAX_EDGE);
        }
    }
}
