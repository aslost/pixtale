# metadata-extractor 的 DirectoryTiffHandler 通过 Class.newInstance() 创建元数据目录。
-keep,allowobfuscation class com.drew.metadata.** extends com.drew.metadata.Directory {
    public <init>();
}
