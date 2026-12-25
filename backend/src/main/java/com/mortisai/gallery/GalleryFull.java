package com.mortisai.gallery;

public class GalleryFull extends RuntimeException {
    public GalleryFull() {
        super("The gallery has reached its storage limit. Delete some images first.");
    }
}
