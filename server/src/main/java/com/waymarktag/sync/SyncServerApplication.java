package com.waymarktag.sync;

import com.waymarktag.sync.config.WaymarkTagProperties;
import java.io.File;
import java.net.URL;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.ConfigurableApplicationContext;

@SpringBootApplication
@EnableConfigurationProperties(WaymarkTagProperties.class)
public class SyncServerApplication {

    /**
     * 必须在 Logger 初始化之前设置日志目录。
     * Logback 在首次 LoggerFactory.getLogger 时读取配置，所以放在静态块里执行。
     */
    static {
        Path logDir = resolveLogDir();
        System.setProperty("waymarktag.log.dir", logDir.toString());
        System.setProperty("logging.file.path", logDir.toString());
    }

    private static final Logger log = LoggerFactory.getLogger(SyncServerApplication.class);

    public static void main(String[] args) {
        SpringApplication.run(SyncServerApplication.class, args);
        Path logFile = Paths.get(System.getProperty("waymarktag.log.dir"), "waymarktag-sync.log")
                .toAbsolutePath()
                .normalize();
        log.info("同步服务已启动，日志文件: {}", logFile);
    }

    /**
     * 日志目录优先级：
     * 1. 显式指定 -Dwaymarktag.log.dir 或 -Dlogging.file.path；
     * 2. 以 java -jar 运行时，取 jar 所在目录下的 logs/；
     * 3. 开发时（target/classes 或多条 classpath）回落到工作目录 ./logs。
     */
    private static Path resolveLogDir() {
        String explicit = firstNonBlank(
                System.getProperty("waymarktag.log.dir"),
                System.getProperty("logging.file.path"));
        if (explicit != null) {
            return Paths.get(explicit).toAbsolutePath().normalize();
        }
        Path jar = locateRunningJar();
        if (jar != null) {
            return jar.getParent().resolve("logs").toAbsolutePath().normalize();
        }
        return Paths.get("./logs").toAbsolutePath().normalize();
    }

    private static Path locateRunningJar() {
        // 1) 代码源位置（普通 jar / 可执行 jar）
        try {
            URL location = SyncServerApplication.class.getProtectionDomain().getCodeSource().getLocation();
            if (location != null) {
                Path path = Paths.get(location.toURI());
                if (Files.isRegularFile(path) && path.getFileName().toString().endsWith(".jar")) {
                    return path.toAbsolutePath().normalize();
                }
            }
        } catch (Exception ignored) {
            /* 继续尝试其他方式 */
        }
        // 2) java -jar 启动时 classpath 只有这一个 jar
        String classPath = System.getProperty("java.class.path");
        if (classPath != null) {
            String[] entries = classPath.split(File.pathSeparator);
            if (entries.length == 1 && entries[0].endsWith(".jar")) {
                Path path = Paths.get(entries[0]).toAbsolutePath().normalize();
                if (Files.isRegularFile(path)) {
                    return path;
                }
            }
        }
        // 3) 兜底：解析启动命令的第一个 jar 参数
        String command = System.getProperty("sun.java.command");
        if (command != null) {
            String first = command.trim().split("\\s+")[0];
            if (first.endsWith(".jar")) {
                Path path = Paths.get(first).toAbsolutePath().normalize();
                if (Files.isRegularFile(path)) {
                    return path;
                }
            }
        }
        return null;
    }

    private static String firstNonBlank(String... values) {
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                return value;
            }
        }
        return null;
    }
}
