package com.mortisai.gallery;

import static org.assertj.core.api.Assertions.assertThat;

import com.mortisai.portrait.PortraitImages;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.*;
import java.util.Arrays;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.mock.web.MockMultipartFile;

class GalleryImagesTest {
    private final GalleryImages images = new GalleryImages(new PortraitImages());

    /** 40x20 with a red top-left quarter, optionally tagged with an EXIF orientation. */
    static byte[] jpeg(int orientation) throws IOException {
        var image = new BufferedImage(40, 20, BufferedImage.TYPE_INT_RGB);
        var graphics = image.createGraphics();
        graphics.setColor(Color.WHITE);
        graphics.fillRect(0, 0, 40, 20);
        graphics.setColor(Color.RED);
        graphics.fillRect(0, 0, 20, 10);
        graphics.dispose();
        var output = new ByteArrayOutputStream();
        ImageIO.write(image, "jpeg", output);
        byte[] plain = output.toByteArray();
        if (orientation == 0) return plain;
        var tagged = new ByteArrayOutputStream();
        tagged.write(plain, 0, 2);
        tagged.write(new byte[] {
            (byte) 0xFF,
            (byte) 0xE1,
            0,
            34,
            'E',
            'x',
            'i',
            'f',
            0,
            0,
            'M',
            'M',
            0,
            42,
            0,
            0,
            0,
            8,
            0,
            1,
            1,
            0x12,
            0,
            3,
            0,
            0,
            0,
            1,
            0,
            (byte) orientation,
            0,
            0,
            0,
            0,
            0,
            0
        });
        tagged.write(plain, 2, plain.length - 2);
        return tagged.toByteArray();
    }

    // Where the stored top-left corner is displayed.
    @ParameterizedTest
    @CsvSource({"0,l,t", "1,l,t", "2,r,t", "3,r,b", "4,l,b", "5,l,t", "6,r,t", "7,r,b", "8,l,b"})
    void thumbnailsAndSizesFollowJpegOrientation(int orientation, char x, char y) throws IOException {
        byte[] bytes = jpeg(orientation);
        var encoded = images.prepare(new MockMultipartFile("file", "a.jpg", "image/jpeg", bytes));
        boolean turned = orientation >= 5;
        assertThat(encoded.width()).isEqualTo(turned ? 20 : 40);
        assertThat(encoded.height()).isEqualTo(turned ? 40 : 20);
        // Orientation 1 is the default, so its EXIF is dropped like other metadata.
        assertThat(encoded.bytes()).isEqualTo(orientation == 1 ? jpeg(0) : bytes);
        var thumbnail = ImageIO.read(new ByteArrayInputStream(encoded.thumbnail()));
        assertThat(thumbnail.getWidth()).isEqualTo(encoded.width());
        for (char h : new char[] {'l', 'r'})
            for (char v : new char[] {'t', 'b'}) {
                var color = new Color(thumbnail.getRGB(
                        h == 'l' ? 3 : thumbnail.getWidth() - 4, v == 't' ? 3 : thumbnail.getHeight() - 4));
                assertThat(color.getGreen() < 128).isEqualTo(h == x && v == y);
            }
    }

    @Test
    void damagedExifIsIgnored() throws IOException {
        byte[] bytes = jpeg(6);
        bytes[17] = 127; // The directory offset now points outside the segment.
        assertThat(GalleryImages.orientation(bytes)).isEqualTo(1);
        assertThat(GalleryImages.orientation(Arrays.copyOf(bytes, 5))).isEqualTo(1);
    }

    @Test
    void transparentImagesKeepTransparencyInTheThumbnail() throws IOException {
        var output = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(900, 600, BufferedImage.TYPE_INT_ARGB), "png", output);
        var encoded = images.prepare(new MockMultipartFile("file", "a.png", "image/png", output.toByteArray()));
        assertThat(encoded.thumbnailType()).isEqualTo("image/png");
        var thumbnail = ImageIO.read(new ByteArrayInputStream(encoded.thumbnail()));
        assertThat(thumbnail.getWidth()).isEqualTo(480);
        assertThat(thumbnail.getRGB(0, 0) >>> 24).isZero();
    }
}
