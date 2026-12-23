[out:json][timeout:180][bbox:31.3,34.85,32.6,35.6];
(
  relation[boundary=administrative][admin_level~"^(7|8|9|10)$"];
  way[boundary=administrative][admin_level~"^(7|8|9|10)$"][name];
  wr[place~"^(city|town|village|hamlet|isolated_dwelling|suburb|neighbourhood)$"];
  wr[landuse=residential][name];
  wr[boundary][boundary!=administrative][name]["name:he"];
);
out body geom;
