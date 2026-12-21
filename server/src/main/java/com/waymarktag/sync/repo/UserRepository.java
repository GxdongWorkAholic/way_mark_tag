package com.waymarktag.sync.repo;

import com.waymarktag.sync.auth.SyncUser;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class UserRepository {

    private final JdbcTemplate jdbc;

    public UserRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<SyncUser> findByTokenHash(String tokenHash) {
        List<SyncUser> rows = jdbc.query(
                "SELECT id, username, token_hash, mac_key, role FROM wmt_user WHERE token_hash = ?",
                (rs, rowNum) -> new SyncUser(
                        rs.getLong("id"),
                        rs.getString("username"),
                        rs.getString("token_hash"),
                        rs.getString("mac_key"),
                        rs.getString("role")),
                tokenHash);
        return rows.stream().findFirst();
    }
}
