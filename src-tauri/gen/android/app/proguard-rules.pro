# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# The page calls window.grapheneBars.setDark (MainActivity.kt): R8 must keep the method under its name
-keepclassmembers class com.graphene.app.BarsBridge {
   @android.webkit.JavascriptInterface <methods>;
}

# Same for window.grapheneShell.leave (Back leaves the app, MainActivity.kt)
-keepclassmembers class com.graphene.app.ShellBridge {
   @android.webkit.JavascriptInterface <methods>;
}

# Same for window.grapheneExport.save (the zip of a vault, MainActivity.kt)
-keepclassmembers class com.graphene.app.ExportBridge {
   @android.webkit.JavascriptInterface <methods>;
}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile